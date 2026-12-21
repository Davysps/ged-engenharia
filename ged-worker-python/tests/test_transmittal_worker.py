import io
import json
import unittest
import zipfile

from transmittal_worker import (
    build_cover_pdf_bytes,
    build_grd_zip_bytes,
    build_manifest,
    build_public_url,
    notify_transmittal,
    process_transmittal,
    resolve_s3_key,
    safe_zip_name,
    webhook_url_for,
)


def sample_payload():
    return {
        'transmittalId': 42,
        'contractId': 7,
        'codigo': 'TR-0002',
        'assunto': 'Emissão <Lote> & Revisão',
        'mensagem': 'Segue lote atualizado.',
        'proposito': 'PARA_APROVACAO',
        'snapshotHash': 'a' * 64,
        'acknowledgmentDueAt': '2026-12-30T12:00:00.000Z',
        'createdAt': '2026-12-20T12:00:00.000Z',
        'createdBy': 'Gestor Teste',
        'supersedes': {'codigo': 'TR-0001', 'assunto': 'Original'},
        'destinatarios': [
            {
                'id': 1,
                'nome': 'Eng. João',
                'email': 'joao@exemplo.com',
                'organizacao': 'Consórcio',
                'tipo': 'EXTERNO',
                'status': 'PENDENTE',
            }
        ],
        'items': [
            {
                'revisionId': 101,
                'codigoDocumento': 'DOC-001',
                'titulo': 'Planta de Fundações',
                'disciplina': 'Civil',
                'versionLabel': 'R1',
                'filePath': 'contratos/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf',
                'fileHash': 'b' * 64,
                'format': 'A2',
                'informationState': 'PUBLISHED',
                'suitabilityCode': 'S3',
                'originalFileName': 'fundacoes-r1.pdf',
                'pageCount': 3,
                'supersededRevisionId': 100,
                'supersededVersionLabel': 'R0',
            },
            {
                'revisionId': 202,
                'codigoDocumento': '../DOC/002',
                'titulo': 'Diagrama Unifilar',
                'disciplina': None,
                'versionLabel': 'R0',
                'filePath': 'https://bucket.s3.sa-east-1.amazonaws.com/contratos/bbbb.pdf',
                'fileHash': 'c' * 64,
                'format': None,
                'informationState': None,
                'suitabilityCode': None,
                'originalFileName': 'unifilar.PDF',
                'pageCount': 1,
                'supersededRevisionId': None,
                'supersededVersionLabel': None,
            },
        ],
    }


class FakeS3:
    def __init__(self, files=None, fail_download=False):
        self.files = files or {}
        self.fail_download = fail_download
        self.downloads = []
        self.uploads = {}

    def download_fileobj(self, bucket, key, buffer):
        self.downloads.append((bucket, key))
        if self.fail_download:
            raise RuntimeError('S3 indisponível')
        content = self.files.get(key)
        if content is None:
            raise RuntimeError(f'Arquivo não encontrado: {key}')
        buffer.write(content)

    def put_object(self, Bucket, Key, Body, ContentType=None):
        self.uploads[Key] = {'Body': Body, 'ContentType': ContentType}


class FakeResponse:
    def raise_for_status(self):
        return None


class FakePost:
    def __init__(self):
        self.calls = []

    def __call__(self, url, json=None, headers=None, timeout=None):
        self.calls.append({'url': url, 'json': json, 'headers': headers, 'timeout': timeout})
        return FakeResponse()


class TransmittalWorkerTests(unittest.TestCase):
    def test_resolve_s3_key_handles_url_and_key(self):
        self.assertEqual(resolve_s3_key('contratos/a.pdf'), 'contratos/a.pdf')
        self.assertEqual(
            resolve_s3_key('https://bucket.s3.sa-east-1.amazonaws.com/contratos/b.pdf'),
            'contratos/b.pdf',
        )
        with self.assertRaises(ValueError):
            resolve_s3_key('')

    def test_safe_zip_name_blocks_traversal_and_keeps_extension(self):
        name = safe_zip_name(2, {'codigoDocumento': '../DOC/002', 'versionLabel': 'R0', 'originalFileName': 'unifilar.PDF'})
        self.assertEqual(name, '02_DOC_002_R0.pdf')
        self.assertNotIn('..', name)
        self.assertNotIn('/', name)
        fallback = safe_zip_name(1, {'codigoDocumento': 'DOC-1', 'versionLabel': 'R1', 'originalFileName': 'x.exe'})
        self.assertTrue(fallback.endswith('.pdf'))

    def test_cover_pdf_is_valid_pdf_and_escapes_markup(self):
        pdf = build_cover_pdf_bytes(sample_payload())
        self.assertTrue(pdf.startswith(b'%PDF-'))
        self.assertGreater(len(pdf), 1000)

    def test_manifest_and_zip_include_cover_items_and_manifest(self):
        payload = sample_payload()
        zip_bytes = build_grd_zip_bytes(payload, {101: b'%PDF-1.4 first', 202: b'%PDF-1.4 second'})
        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
            names = zf.namelist()
            self.assertIn('GRD_TR-0002_capa.pdf', names)
            self.assertIn('01_DOC-001_R1.pdf', names)
            self.assertIn('02_DOC_002_R0.pdf', names)
            self.assertIn('manifest.json', names)
            manifest = json.loads(zf.read('manifest.json').decode('utf-8'))
            self.assertEqual(manifest['snapshotHash'], 'a' * 64)
            self.assertEqual(len(manifest['items']), 2)
            self.assertEqual(manifest['items'][0]['supersededVersionLabel'], 'R0')
            self.assertEqual(zf.read('01_DOC-001_R1.pdf'), b'%PDF-1.4 first')

    def test_zip_fails_when_revision_file_missing(self):
        with self.assertRaises(ValueError):
            build_grd_zip_bytes(sample_payload(), {101: b'%PDF'})

    def test_build_manifest_and_public_url(self):
        manifest = build_manifest(sample_payload())
        self.assertEqual(manifest['codigo'], 'TR-0002')
        self.assertEqual(manifest['destinatarios'][0]['nome'], 'Eng. João')
        self.assertEqual(
            build_public_url('bucket', 'sa-east-1', 'grd/7/TR-0002/pacote.zip'),
            'https://bucket.s3.sa-east-1.amazonaws.com/grd/7/TR-0002/pacote.zip',
        )

    def test_webhook_url_and_notify_sends_secret(self):
        self.assertEqual(
            webhook_url_for(42, 'http://api/webhooks/transmittals/'),
            'http://api/webhooks/transmittals/42/complete',
        )
        post = FakePost()
        notify_transmittal(42, {'zipUrl': 'z'}, post=post, base_url='http://api', secret='s3cr3t')
        self.assertEqual(post.calls[0]['headers']['x-internal-secret'], 's3cr3t')
        self.assertEqual(post.calls[0]['url'], 'http://api/42/complete')

    def test_process_transmittal_success_uploads_and_notifies(self):
        payload = sample_payload()
        s3 = FakeS3(
            files={
                'contratos/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf': b'%PDF-1.4 A',
                'contratos/bbbb.pdf': b'%PDF-1.4 B',
            }
        )
        post = FakePost()
        ok = process_transmittal(
            payload,
            s3_client=s3,
            post=post,
            bucket='ged-bucket',
            region='sa-east-1',
            secret='sec',
            webhook_base='http://api/webhooks/transmittals',
        )
        self.assertTrue(ok)
        self.assertEqual(len(s3.downloads), 2)
        self.assertIn('grd/7/TR-0002/capa.pdf', s3.uploads)
        self.assertIn('grd/7/TR-0002/pacote.zip', s3.uploads)
        self.assertEqual(s3.uploads['grd/7/TR-0002/capa.pdf']['ContentType'], 'application/pdf')
        self.assertEqual(s3.uploads['grd/7/TR-0002/pacote.zip']['ContentType'], 'application/zip')
        self.assertEqual(len(post.calls), 1)
        self.assertEqual(
            post.calls[0]['json'],
            {
                'zipUrl': 'https://ged-bucket.s3.sa-east-1.amazonaws.com/grd/7/TR-0002/pacote.zip',
                'pdfCapaUrl': 'https://ged-bucket.s3.sa-east-1.amazonaws.com/grd/7/TR-0002/capa.pdf',
            },
        )

    def test_process_transmittal_failure_notifies_error(self):
        payload = sample_payload()
        s3 = FakeS3(fail_download=True)
        post = FakePost()
        ok = process_transmittal(
            payload,
            s3_client=s3,
            post=post,
            bucket='ged-bucket',
            secret='sec',
            webhook_base='http://api',
        )
        self.assertFalse(ok)
        self.assertEqual(len(s3.uploads), 0)
        self.assertEqual(len(post.calls), 1)
        self.assertIn('errorMsg', post.calls[0]['json'])
        self.assertIn('S3 indisponível', post.calls[0]['json']['errorMsg'])


if __name__ == '__main__':
    unittest.main()
