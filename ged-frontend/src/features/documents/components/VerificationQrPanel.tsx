import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, ExternalLink, Loader2, QrCode, RefreshCw } from 'lucide-react';
import {
  verificationService,
  type DocumentVerification,
} from '../../../services/verification.service';
import { getApiErrorMessage } from '../../../lib/errors';

interface VerificationQrPanelProps {
  contractId: number;
  documentId: number;
  revisionId?: number;
  revisionLabel?: string;
}

export function VerificationQrPanel({
  contractId,
  documentId,
  revisionId,
  revisionLabel,
}: VerificationQrPanelProps) {
  const [verification, setVerification] = useState<DocumentVerification | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    verificationService
      .getDocument(contractId, documentId, revisionId)
      .then(async (data) => {
        if (!active) return;
        setVerification(data);
        setError(null);
        try {
          const dataUrl = await QRCode.toDataURL(data.url, { width: 220, margin: 1 });
          if (active) setQrDataUrl(dataUrl);
        } catch {
          if (active) setQrDataUrl(null);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(getApiErrorMessage(err, 'Não foi possível gerar o QR de verificação.'));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [contractId, documentId, revisionId, reloadKey]);

  const handleRetry = () => {
    setIsLoading(true);
    setError(null);
    setVerification(null);
    setQrDataUrl(null);
    setReloadKey((key) => key + 1);
  };

  const handleCopy = async () => {
    if (!verification) return;
    try {
      await navigator.clipboard.writeText(verification.url);
      setCopied(true);
    } catch {
      setError('Não foi possível copiar o link. Selecione o link manualmente.');
    }
  };

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mb-6">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <QrCode className="w-5 h-5 text-indigo-600" />
          <h2 className="text-lg font-bold text-gray-800">Verificação por QR</h2>
          {revisionLabel && (
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
              {revisionLabel}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={handleRetry}
          className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition"
          title="Recarregar QR"
          aria-label="Recarregar QR"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Gerando QR de verificação...
        </div>
      ) : error && !verification ? (
        <div role="alert" className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg p-3">
          {error}
        </div>
      ) : verification ? (
        <div className="flex flex-col sm:flex-row gap-5 items-start">
          {qrDataUrl && (
            <img
              src={qrDataUrl}
              alt="QR code de verificação da revisão vigente"
              className="w-40 h-40 rounded-lg border border-gray-100 bg-white"
            />
          )}
          <div className="flex-1 space-y-3 min-w-0">
            <p className="text-sm text-slate-600">
              Aponte a câmera para confirmar a autenticidade e se a revisão é a vigente, sem
              necessidade de login.
            </p>
            <div className="text-xs font-mono text-slate-600 bg-slate-50 border border-gray-100 rounded-lg p-2 break-all">
              {verification.url}
            </div>
            {error && (
              <p role="alert" className="text-xs text-red-600">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-gray-200 text-slate-700 hover:bg-slate-50 transition"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Link copiado!' : 'Copiar link'}
              </button>
              <a
                href={verification.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-gray-200 text-slate-700 hover:bg-slate-50 transition"
              >
                <ExternalLink className="w-4 h-4" />
                Abrir verificação
              </a>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
