"""Worker de GRD (Guia de Remessa de Documentos) — Fase 4.3.

Consome a fila SQS de transmittals, gera a capa PDF a partir do snapshot
imutável persistido no backend, baixa os PDFs das revisões do S3, monta um
pacote ZIP determinístico (capa + PDFs + manifest.json) e notifica o backend
via webhook interno autenticado por `x-internal-secret`.

Funções puras (capa, ZIP, nomes seguros, manifesto) são testáveis sem AWS.
"""

from __future__ import annotations

import io
import json
import os
import re
import tempfile
import zipfile
from datetime import datetime, timezone
from typing import Any, Callable
from urllib.parse import urlparse
from xml.sax.saxutils import escape

import boto3
import requests
from botocore.exceptions import ClientError
from dotenv import load_dotenv

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.env')
load_dotenv(dotenv_path=env_path)

SQS_QUEUE_URL = os.environ.get('AWS_SQS_TRANSMITTAL_QUEUE_URL')
S3_BUCKET = os.environ.get('AWS_S3_BUCKET')
AWS_REGION = os.environ.get('AWS_REGION', 'us-east-1')
INTERNAL_SECRET = os.environ.get('GED_INTERNAL_SECRET')
WEBHOOK_BASE_URL = (
    os.environ.get('GRD_WEBHOOK_BASE_URL')
    or os.environ.get('WEBHOOK_BASE_URL')
    or 'http://localhost:3000/webhooks/transmittals'
)


def resolve_s3_key(file_path: str) -> str:
    """Extrai a chave S3 de uma URL completa ou retorna o próprio caminho."""
    if not file_path:
        raise ValueError('filePath vazio no item da GRD.')
    if file_path.startswith('http://') or file_path.startswith('https://'):
        parsed = urlparse(file_path)
        key = parsed.path.lstrip('/')
    else:
        key = file_path.lstrip('/')
    if not key:
        raise ValueError(f'Não foi possível extrair a chave S3 de: {file_path}')
    return key


def _sanitize_token(value: Any, max_len: int = 60) -> str:
    raw = str(value or '').strip()
    safe = re.sub(r'[^A-Za-z0-9._-]+', '_', raw)
    safe = safe.strip('._-')
    return (safe or 'documento')[:max_len]


def safe_zip_name(index: int, item: dict[str, Any]) -> str:
    """Nome seguro e determinístico para o PDF dentro do ZIP (sem path traversal)."""
    codigo = _sanitize_token(item.get('codigoDocumento') or 'DOC')
    versao = _sanitize_token(item.get('versionLabel') or 'R0', max_len=20)
    original = str(item.get('originalFileName') or '').strip()
    ext = os.path.splitext(original)[1].lower()
    if ext not in ('.pdf', '.dwg', '.dxf', '.doc', '.docx', '.xls', '.xlsx'):
        ext = '.pdf'
    return f'{index:02d}_{codigo}_{versao}{ext}'


def _format_datetime(value: Any) -> str:
    if not value:
        return '—'
    text = str(value)
    try:
        parsed = datetime.fromisoformat(text.replace('Z', '+00:00'))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).strftime('%d/%m/%Y %H:%M UTC')
    except ValueError:
        return text


def _p(value: Any) -> Paragraph:
    return Paragraph(escape(str(value if value is not None else '—')).replace('\n', '<br/>'))


def build_cover_pdf_bytes(payload: dict[str, Any]) -> bytes:
    """Gera a capa PDF da GRD a partir do snapshot imutável."""
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=15 * mm,
        bottomMargin=15 * mm,
        title=f"GRD {payload.get('codigo', '')}",
        author='Bramen Docs',
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        'GrdTitle',
        parent=styles['Heading1'],
        fontSize=15,
        spaceAfter=6,
    )
    section_style = ParagraphStyle(
        'GrdSection',
        parent=styles['Heading2'],
        fontSize=11,
        spaceBefore=10,
        spaceAfter=4,
    )
    body_style = ParagraphStyle(
        'GrdBody',
        parent=styles['BodyText'],
        fontSize=8.5,
        leading=11,
    )
    small_style = ParagraphStyle(
        'GrdSmall',
        parent=styles['BodyText'],
        fontSize=7,
        leading=9,
    )

    story: list[Any] = []
    story.append(Paragraph('GUIA DE REMESSA DE DOCUMENTOS (GRD)', title_style))
    story.append(
        Paragraph(
            f"<b>Código:</b> {escape(str(payload.get('codigo', '—')))} &nbsp;&nbsp; "
            f"<b>Contrato:</b> {escape(str(payload.get('contractId', '—')))}",
            body_style,
        )
    )
    story.append(
        Paragraph(
            f"<b>Assunto:</b> {escape(str(payload.get('assunto', '—')))}",
            body_style,
        )
    )
    story.append(
        Paragraph(
            f"<b>Propósito:</b> {escape(str(payload.get('proposito', '—')))} &nbsp;&nbsp; "
            f"<b>Emitida em:</b> {escape(_format_datetime(payload.get('createdAt')))} &nbsp;&nbsp; "
            f"<b>Emitida por:</b> {escape(str(payload.get('createdBy') or '—'))}",
            body_style,
        )
    )
    if payload.get('mensagem'):
        story.append(Paragraph(f"<b>Mensagem:</b> {escape(str(payload['mensagem']))}", body_style))
    if payload.get('acknowledgmentDueAt'):
        story.append(
            Paragraph(
                f"<b>Prazo de acknowledgment:</b> {escape(_format_datetime(payload.get('acknowledgmentDueAt')))}",
                body_style,
            )
        )
    supersedes = payload.get('supersedes')
    if supersedes:
        story.append(
            Paragraph(
                f"<b>Substitui a GRD:</b> {escape(str(supersedes.get('codigo', '—')))} — "
                f"{escape(str(supersedes.get('assunto', '—')))}",
                body_style,
            )
        )
    story.append(
        Paragraph(
            f"<b>Hash do snapshot:</b> {escape(str(payload.get('snapshotHash') or '—'))}",
            small_style,
        )
    )

    story.append(Paragraph('Documentos do lote (snapshot imutável)', section_style))
    item_rows: list[list[Any]] = [
        [
            Paragraph('<b>#</b>', small_style),
            Paragraph('<b>Código</b>', small_style),
            Paragraph('<b>Título</b>', small_style),
            Paragraph('<b>Disciplina</b>', small_style),
            Paragraph('<b>Rev.</b>', small_style),
            Paragraph('<b>Formato</b>', small_style),
            Paragraph('<b>Substitui</b>', small_style),
            Paragraph('<b>Hash arquivo</b>', small_style),
        ]
    ]
    for idx, item in enumerate(payload.get('items') or [], start=1):
        superseded = item.get('supersededVersionLabel') or (
            str(item.get('supersededRevisionId'))
            if item.get('supersededRevisionId') is not None
            else '—'
        )
        file_hash = str(item.get('fileHash') or '—')
        item_rows.append(
            [
                Paragraph(str(idx), small_style),
                _p(item.get('codigoDocumento')),
                _p(item.get('titulo')),
                _p(item.get('disciplina')),
                _p(item.get('versionLabel')),
                _p(item.get('format')),
                _p(superseded),
                Paragraph(escape(file_hash[:16]), small_style),
            ]
        )
    if len(item_rows) == 1:
        item_rows.append([Paragraph('Nenhum documento no lote.', small_style)] + [''] * 7)

    item_table = Table(
        item_rows,
        colWidths=[8 * mm, 24 * mm, 38 * mm, 22 * mm, 12 * mm, 14 * mm, 14 * mm, 24 * mm],
        repeatRows=1,
    )
    item_table.setStyle(
        TableStyle(
            [
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#e8edf5')),
                ('GRID', (0, 0), (-1, -1), 0.3, colors.HexColor('#b6c2d4')),
                ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ('LEFTPADDING', (0, 0), (-1, -1), 2),
                ('RIGHTPADDING', (0, 0), (-1, -1), 2),
                ('TOPPADDING', (0, 0), (-1, -1), 2),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 2),
            ]
        )
    )
    story.append(item_table)

    story.append(Paragraph('Destinatários', section_style))
    recipient_rows: list[list[Any]] = [
        [
            Paragraph('<b>Nome</b>', small_style),
            Paragraph('<b>E-mail</b>', small_style),
            Paragraph('<b>Organização</b>', small_style),
            Paragraph('<b>Tipo</b>', small_style),
            Paragraph('<b>Status</b>', small_style),
        ]
    ]
    for recipient in payload.get('destinatarios') or []:
        recipient_rows.append(
            [
                _p(recipient.get('nome')),
                _p(recipient.get('email')),
                _p(recipient.get('organizacao')),
                _p(recipient.get('tipo')),
                _p(recipient.get('status', 'PENDENTE')),
            ]
        )
    if len(recipient_rows) == 1:
        recipient_rows.append([Paragraph('Sem destinatários registados.', small_style)] + [''] * 4)
    recipient_table = Table(
        recipient_rows,
        colWidths=[42 * mm, 50 * mm, 42 * mm, 18 * mm, 24 * mm],
        repeatRows=1,
    )
    recipient_table.setStyle(
        TableStyle(
            [
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#e8edf5')),
                ('GRID', (0, 0), (-1, -1), 0.3, colors.HexColor('#b6c2d4')),
                ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ('LEFTPADDING', (0, 0), (-1, -1), 2),
                ('RIGHTPADDING', (0, 0), (-1, -1), 2),
                ('TOPPADDING', (0, 0), (-1, -1), 2),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 2),
            ]
        )
    )
    story.append(recipient_table)
    story.append(Spacer(1, 6 * mm))
    story.append(
        Paragraph(
            'Documento gerado automaticamente pelo Bramen Docs a partir do snapshot '
            'imutável da GRD. O hash do snapshot e os hashes de arquivo permitem '
            'verificação de integridade posterior.',
            small_style,
        )
    )

    doc.build(story)
    return buffer.getvalue()


def build_manifest(payload: dict[str, Any]) -> dict[str, Any]:
    """Manifesto JSON determinístico incluído no ZIP da GRD."""
    return {
        'codigo': payload.get('codigo'),
        'contractId': payload.get('contractId'),
        'assunto': payload.get('assunto'),
        'proposito': payload.get('proposito'),
        'snapshotHash': payload.get('snapshotHash'),
        'createdAt': payload.get('createdAt'),
        'acknowledgmentDueAt': payload.get('acknowledgmentDueAt'),
        'supersedes': payload.get('supersedes'),
        'destinatarios': [
            {
                'nome': recipient.get('nome'),
                'email': recipient.get('email'),
                'organizacao': recipient.get('organizacao'),
                'tipo': recipient.get('tipo'),
            }
            for recipient in payload.get('destinatarios') or []
        ],
        'items': [
            {
                'revisionId': item.get('revisionId'),
                'codigoDocumento': item.get('codigoDocumento'),
                'titulo': item.get('titulo'),
                'disciplina': item.get('disciplina'),
                'versionLabel': item.get('versionLabel'),
                'fileHash': item.get('fileHash'),
                'format': item.get('format'),
                'informationState': item.get('informationState'),
                'suitabilityCode': item.get('suitabilityCode'),
                'originalFileName': item.get('originalFileName'),
                'pageCount': item.get('pageCount'),
                'supersededRevisionId': item.get('supersededRevisionId'),
                'supersededVersionLabel': item.get('supersededVersionLabel'),
            }
            for item in payload.get('items') or []
        ],
    }


def build_grd_zip_bytes(
    payload: dict[str, Any],
    files_by_revision: dict[int, bytes],
) -> bytes:
    """Monta o ZIP da GRD: capa PDF + PDFs do lote + manifest.json."""
    buffer = io.BytesIO()
    cover_pdf = build_cover_pdf_bytes(payload)
    with zipfile.ZipFile(buffer, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        cover_name = f"GRD_{_sanitize_token(payload.get('codigo') or 'GRD')}_capa.pdf"
        zf.writestr(cover_name, cover_pdf)
        for idx, item in enumerate(payload.get('items') or [], start=1):
            revision_id = int(item['revisionId'])
            content = files_by_revision.get(revision_id)
            if content is None:
                raise ValueError(f"Arquivo ausente para a revisão {revision_id} no ZIP da GRD.")
            zf.writestr(safe_zip_name(idx, item), content)
        manifest = json.dumps(build_manifest(payload), ensure_ascii=False, sort_keys=True, indent=2)
        zf.writestr('manifest.json', manifest.encode('utf-8'))
    return buffer.getvalue()


def build_public_url(bucket: str, region: str, key: str) -> str:
    return f'https://{bucket}.s3.{region}.amazonaws.com/{key}'


def webhook_url_for(transmittal_id: int, base_url: str | None = None) -> str:
    base = (base_url or WEBHOOK_BASE_URL).rstrip('/')
    return f'{base}/{transmittal_id}/complete'


def notify_transmittal(
    transmittal_id: int,
    payload: dict[str, Any],
    post: Callable[..., Any] = requests.patch,
    base_url: str | None = None,
    secret: str | None = None,
) -> bool:
    """Envia o resultado do processamento ao webhook interno do backend."""
    headers = {
        'Content-Type': 'application/json',
        'x-internal-secret': secret if secret is not None else (INTERNAL_SECRET or ''),
    }
    response = post(webhook_url_for(transmittal_id, base_url), json=payload, headers=headers, timeout=30)
    response.raise_for_status()
    return True


def process_transmittal(
    payload: dict[str, Any],
    *,
    s3_client: Any = None,
    post: Callable[..., Any] = requests.patch,
    bucket: str | None = None,
    region: str | None = None,
    secret: str | None = None,
    webhook_base: str | None = None,
) -> bool:
    """Processa uma GRD: baixa PDFs, gera capa/ZIP, sobe ao S3 e notifica o backend."""
    client = s3_client or boto3.client('s3', region_name=region or AWS_REGION)
    bucket_name = bucket or S3_BUCKET
    region_name = region or AWS_REGION
    transmittal_id = int(payload['transmittalId'])
    codigo = _sanitize_token(payload.get('codigo') or f'GRD_{transmittal_id}')

    try:
        if not bucket_name:
            raise RuntimeError('AWS_S3_BUCKET não configurado no worker de GRD.')

        files_by_revision: dict[int, bytes] = {}
        for item in payload.get('items') or []:
            key = resolve_s3_key(str(item.get('filePath') or ''))
            buffer = io.BytesIO()
            client.download_fileobj(bucket_name, key, buffer)
            files_by_revision[int(item['revisionId'])] = buffer.getvalue()

        cover_pdf = build_cover_pdf_bytes(payload)
        zip_bytes = build_grd_zip_bytes(payload, files_by_revision)

        prefix = f'grd/{payload.get("contractId", "0")}/{codigo}'
        cover_key = f'{prefix}/capa.pdf'
        zip_key = f'{prefix}/pacote.zip'
        client.put_object(
            Bucket=bucket_name,
            Key=cover_key,
            Body=cover_pdf,
            ContentType='application/pdf',
        )
        client.put_object(
            Bucket=bucket_name,
            Key=zip_key,
            Body=zip_bytes,
            ContentType='application/zip',
        )

        notify_transmittal(
            transmittal_id,
            {
                'zipUrl': build_public_url(bucket_name, region_name, zip_key),
                'pdfCapaUrl': build_public_url(bucket_name, region_name, cover_key),
            },
            post=post,
            base_url=webhook_base,
            secret=secret,
        )
        print(f'[GED-GRD] GRD {codigo} processada e notificada (ID {transmittal_id}).')
        return True
    except Exception as exc:  # noqa: BLE001 - worker precisa reportar qualquer falha
        print(f'[GED-GRD] Falha ao processar GRD {transmittal_id}: {exc}')
        try:
            notify_transmittal(
                transmittal_id,
                {'errorMsg': str(exc)[:2000]},
                post=post,
                base_url=webhook_base,
                secret=secret,
            )
        except Exception as webhook_error:  # noqa: BLE001
            print(f'[GED-GRD] Webhook de falha também falhou: {webhook_error}')
        return False


def main_loop() -> None:
    if not all([SQS_QUEUE_URL, S3_BUCKET, INTERNAL_SECRET]):
        print(
            '[GED-GRD] ERRO DE AMBIENTE: configure AWS_SQS_TRANSMITTAL_QUEUE_URL, '
            'AWS_S3_BUCKET e GED_INTERNAL_SECRET.'
        )
        return

    sqs = boto3.client('sqs', region_name=AWS_REGION)
    s3 = boto3.client('s3', region_name=AWS_REGION)
    print('[GED-GRD] Listener SQS ativo via Long Polling (capa PDF + pacote ZIP).')

    while True:
        try:
            response = sqs.receive_message(
                QueueUrl=SQS_QUEUE_URL,
                MaxNumberOfMessages=1,
                WaitTimeSeconds=20,
            )
            for msg in response.get('Messages', []):
                try:
                    body = json.loads(msg['Body'])
                    success = process_transmittal(body, s3_client=s3)
                    if success:
                        sqs.delete_message(
                            QueueUrl=SQS_QUEUE_URL,
                            ReceiptHandle=msg['ReceiptHandle'],
                        )
                except json.JSONDecodeError:
                    print('[GED-GRD] Descarte: payload não é JSON.')
                    sqs.delete_message(
                        QueueUrl=SQS_QUEUE_URL,
                        ReceiptHandle=msg['ReceiptHandle'],
                    )
        except ClientError as exc:
            print(f'[GED-GRD] AWS SQS Connection Error: {exc}')
        except KeyboardInterrupt:
            print('[GED-GRD] Serviço de GRD encerrado.')
            break


if __name__ == '__main__':
    main_loop()
