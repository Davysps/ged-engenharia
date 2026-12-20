import { FileSignature } from 'lucide-react';
import { shortSignatureHash } from '../lib/review';

interface SignatureStampProps {
  signatureHash?: string | null;
  reviewerName?: string | null;
  signerIp?: string | null;
  reviewedAt?: string | null;
}

/**
 * Bloco de assinatura eletrônica do parecer (FASE 4.2): exibe o hash SHA-256
 * canônico, o revisor, o IP de origem e o timestamp da decisão. O hash completo
 * fica disponível em `title` para conferência/auditoria.
 */
export function SignatureStamp({
  signatureHash,
  reviewerName,
  signerIp,
  reviewedAt,
}: SignatureStampProps) {
  if (!signatureHash) return null;

  const reviewedLabel = reviewedAt
    ? new Date(reviewedAt).toLocaleString('pt-BR')
    : null;

  return (
    <div
      data-testid="signature-stamp"
      className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] text-emerald-900"
    >
      <div className="flex items-center gap-1.5 font-semibold text-emerald-800">
        <FileSignature className="h-3.5 w-3.5" />
        Assinatura eletrônica do parecer
      </div>
      <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1">
        <div>
          <dt className="text-emerald-700/80">Hash SHA-256</dt>
          <dd className="font-mono break-all" title={signatureHash}>
            {shortSignatureHash(signatureHash)}
          </dd>
        </div>
        {signerIp && (
          <div>
            <dt className="text-emerald-700/80">IP de origem</dt>
            <dd className="font-mono">{signerIp}</dd>
          </div>
        )}
        {reviewerName && (
          <div>
            <dt className="text-emerald-700/80">Revisor</dt>
            <dd>{reviewerName}</dd>
          </div>
        )}
        {reviewedLabel && (
          <div>
            <dt className="text-emerald-700/80">Timestamp</dt>
            <dd>{reviewedLabel}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}
