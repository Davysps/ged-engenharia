import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Image, Loader2, Palette, Save } from 'lucide-react';
import { useOrganization } from '../../../contexts/OrganizationContext';
import { useBranding } from '../../../contexts/BrandingContext';
import { brandingService, type BrandingUpdateInput } from '../../../services/branding.service';
import {
  DEFAULT_PRIMARY_COLOR,
  EMPTY_BRANDING,
  type OrganizationBranding,
} from '../../../lib/branding';
import { getApiErrorMessage } from '../../../lib/errors';

interface FormState {
  logoUrl: string;
  primaryColor: string;
  secondaryColor: string;
  portalTitle: string;
  senderName: string;
  senderEmail: string;
  replyTo: string;
  footerText: string;
  supportEmail: string;
}

function toFormState(branding: OrganizationBranding): FormState {
  return {
    logoUrl: branding.logoUrl ?? '',
    primaryColor: branding.primaryColor,
    secondaryColor: branding.secondaryColor ?? '',
    portalTitle: branding.portalTitle ?? '',
    senderName: branding.senderName ?? '',
    senderEmail: branding.senderEmail ?? '',
    replyTo: branding.replyTo ?? '',
    footerText: branding.footerText ?? '',
    supportEmail: branding.supportEmail ?? '',
  };
}

function toPayload(form: FormState): BrandingUpdateInput {
  const nullable = (value: string) => {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  };
  return {
    logoUrl: nullable(form.logoUrl),
    primaryColor: form.primaryColor.trim() || DEFAULT_PRIMARY_COLOR,
    secondaryColor: nullable(form.secondaryColor),
    portalTitle: nullable(form.portalTitle),
    senderName: nullable(form.senderName),
    senderEmail: nullable(form.senderEmail),
    replyTo: nullable(form.replyTo),
    footerText: nullable(form.footerText),
    supportEmail: nullable(form.supportEmail),
  };
}

export function BrandingSettingsPage() {
  const { activeOrganization } = useOrganization();
  const { refreshBranding } = useBranding();

  const [form, setForm] = useState<FormState>(() => toFormState(EMPTY_BRANDING));
  const [organizationName, setOrganizationName] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const canManage = activeOrganization?.role === 'ORG_ADMIN';
  const organizationId = activeOrganization?.id ?? null;

  useEffect(() => {
    if (!organizationId || !canManage) return;
    let active = true;
    brandingService
      .getOrganization(organizationId)
      .then((data) => {
        if (!active) return;
        setOrganizationName(data.organizationName);
        setForm(toFormState(data.branding));
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(getApiErrorMessage(err, 'Não foi possível carregar a configuração de marca.'));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [organizationId, canManage]);

  const updateField = (field: keyof FormState, value: string) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setSuccess(null);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeOrganization) return;
    setError(null);
    setSuccess(null);
    setIsSaving(true);
    try {
      const data = await brandingService.updateOrganization(
        activeOrganization.id,
        toPayload(form)
      );
      setOrganizationName(data.organizationName);
      setForm(toFormState(data.branding));
      setSuccess('Branding salvo com sucesso.');
      await refreshBranding();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Não foi possível salvar o branding.'));
    } finally {
      setIsSaving(false);
    }
  };

  if (!activeOrganization || !canManage) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-gray-200 rounded-xl p-8 max-w-md text-center space-y-4">
          <Palette className="w-10 h-10 text-slate-400 mx-auto" />
          <h1 className="text-xl font-bold text-slate-800">Branding da organização</h1>
          <p className="text-sm text-slate-600">
            Apenas administradores da organização podem configurar o branding white-label.
          </p>
          <Link to="/dashboard" className="inline-flex items-center gap-1 text-blue-600 hover:underline">
            <ArrowLeft className="w-4 h-4" /> Voltar ao dashboard
          </Link>
        </div>
      </div>
    );
  }

  const previewTitle = form.portalTitle.trim() || organizationName || activeOrganization.nome;
  const previewColor = /^#[0-9a-fA-F]{6}$/.test(form.primaryColor.trim())
    ? form.primaryColor.trim()
    : DEFAULT_PRIMARY_COLOR;

  return (
    <div className="min-h-screen bg-slate-50 p-6 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
              <Palette className="w-6 h-6 text-[var(--brand-primary)]" />
              Branding da organização
            </h1>
            <p className="text-sm text-slate-500">
              Personalize logo, cores, título do portal e remetente de e-mail.
            </p>
          </div>
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-white rounded-lg border border-gray-200"
          >
            <ArrowLeft className="w-4 h-4" /> Voltar
          </Link>
        </header>

        {error && (
          <div role="alert" className="p-3 bg-red-50 text-red-700 border border-red-200 rounded-lg text-sm">
            {error}
          </div>
        )}
        {success && (
          <div
            role="status"
            className="p-3 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-sm flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4" /> {success}
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center gap-2 text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin" /> Carregando branding...
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <form onSubmit={handleSubmit} className="lg:col-span-2 bg-white rounded-xl border border-gray-200 p-6 space-y-5">
              <div>
                <label htmlFor="branding-logo" className="block text-sm font-medium text-gray-700 mb-1">
                  URL do logo
                </label>
                <input
                  id="branding-logo"
                  type="url"
                  value={form.logoUrl}
                  onChange={(e) => updateField('logoUrl', e.target.value)}
                  placeholder="https://cdn.exemplo.com/logo.png"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[var(--brand-primary)] outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="branding-primary" className="block text-sm font-medium text-gray-700 mb-1">
                    Cor primária (hex)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label="Seletor da cor primária"
                      value={previewColor}
                      onChange={(e) => updateField('primaryColor', e.target.value)}
                      className="h-10 w-12 rounded border border-gray-300"
                    />
                    <input
                      id="branding-primary"
                      type="text"
                      value={form.primaryColor}
                      onChange={(e) => updateField('primaryColor', e.target.value)}
                      placeholder="#0B2230"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[var(--brand-primary)] outline-none font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="branding-secondary" className="block text-sm font-medium text-gray-700 mb-1">
                    Cor secundária (hex, opcional)
                  </label>
                  <input
                    id="branding-secondary"
                    type="text"
                    value={form.secondaryColor}
                    onChange={(e) => updateField('secondaryColor', e.target.value)}
                    placeholder="#0F766E"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[var(--brand-primary)] outline-none font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="branding-title" className="block text-sm font-medium text-gray-700 mb-1">
                  Título do portal
                </label>
                <input
                  id="branding-title"
                  type="text"
                  maxLength={120}
                  value={form.portalTitle}
                  onChange={(e) => updateField('portalTitle', e.target.value)}
                  placeholder="Portal do Cliente"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[var(--brand-primary)] outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="branding-sender-name" className="block text-sm font-medium text-gray-700 mb-1">
                    Nome do remetente
                  </label>
                  <input
                    id="branding-sender-name"
                    type="text"
                    maxLength={120}
                    value={form.senderName}
                    onChange={(e) => updateField('senderName', e.target.value)}
                    placeholder="Equipe de Documentos"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="branding-sender-email" className="block text-sm font-medium text-gray-700 mb-1">
                    E-mail do remetente
                  </label>
                  <input
                    id="branding-sender-email"
                    type="email"
                    value={form.senderEmail}
                    onChange={(e) => updateField('senderEmail', e.target.value)}
                    placeholder="docs@suaempresa.com.br"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="branding-reply-to" className="block text-sm font-medium text-gray-700 mb-1">
                    Responder para
                  </label>
                  <input
                    id="branding-reply-to"
                    type="email"
                    value={form.replyTo}
                    onChange={(e) => updateField('replyTo', e.target.value)}
                    placeholder="resposta@suaempresa.com.br"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="branding-support" className="block text-sm font-medium text-gray-700 mb-1">
                    E-mail de suporte
                  </label>
                  <input
                    id="branding-support"
                    type="email"
                    value={form.supportEmail}
                    onChange={(e) => updateField('supportEmail', e.target.value)}
                    placeholder="suporte@suaempresa.com.br"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="branding-footer" className="block text-sm font-medium text-gray-700 mb-1">
                  Texto de rodapé
                </label>
                <textarea
                  id="branding-footer"
                  rows={3}
                  maxLength={500}
                  value={form.footerText}
                  onChange={(e) => updateField('footerText', e.target.value)}
                  placeholder="© Sua Empresa — Todos os direitos reservados"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none resize-none"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white disabled:opacity-70"
                  style={{ backgroundColor: previewColor }}
                >
                  {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  Salvar branding
                </button>
              </div>
            </form>

            <aside className="bg-white rounded-xl border border-gray-200 p-6 h-fit space-y-4">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">Pré-visualização</h2>
              <div className="rounded-xl border border-gray-100 overflow-hidden">
                <div className="p-4 text-white flex items-center gap-3" style={{ backgroundColor: previewColor }}>
                  {form.logoUrl.trim() ? (
                    <img
                      src={form.logoUrl.trim()}
                      alt="Logo da organização"
                      className="w-9 h-9 rounded-lg object-contain bg-white/90 p-1"
                    />
                  ) : (
                    <span className="w-9 h-9 rounded-lg bg-white/20 flex items-center justify-center">
                      <Image className="w-5 h-5" />
                    </span>
                  )}
                  <div>
                    <p className="font-bold leading-tight">{previewTitle}</p>
                    <p className="text-xs opacity-80">{organizationName || activeOrganization.nome}</p>
                  </div>
                </div>
                <div className="p-4 space-y-2 bg-slate-50">
                  <p className="text-sm text-gray-600">Assim o login e o portal do cliente serão exibidos.</p>
                  {form.footerText.trim() && (
                    <p className="text-xs text-gray-400">{form.footerText.trim()}</p>
                  )}
                </div>
              </div>
              <p className="text-xs text-gray-500">
                O remetente é aplicado aos e-mails transacionais da organização; sem e-mail de
                remetente configurado, o sistema usa o remetente global.
              </p>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
