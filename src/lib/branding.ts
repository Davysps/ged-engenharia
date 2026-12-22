import { z } from 'zod';

export const DEFAULT_PRIMARY_COLOR = '#0B2230';
export const DEFAULT_SECONDARY_COLOR = '#0F766E';

export interface OrganizationBranding {
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string | null;
  portalTitle: string | null;
  senderName: string | null;
  senderEmail: string | null;
  replyTo: string | null;
  footerText: string | null;
  supportEmail: string | null;
}

export interface PublicOrganizationBranding {
  organizationName: string;
  slug: string;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string | null;
  portalTitle: string;
  footerText: string | null;
  supportEmail: string | null;
}

export class BrandingValidationError extends Error {
  readonly code = 'BRANDING_INVALID';
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Branding inválido: ${issues.join('; ')}`);
    this.name = 'BrandingValidationError';
    this.issues = issues;
  }
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional();

const nullableEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine((value) => value === '' || EMAIL.test(value), 'E-mail inválido.')
  .transform((value) => (value === '' ? null : value))
  .nullable()
  .optional();

const nullableColor = z
  .string()
  .trim()
  .refine((value) => value === '' || HEX_COLOR.test(value), 'Cor deve estar no formato #RRGGBB.')
  .transform((value) => (value === '' ? null : value.toUpperCase()))
  .nullable()
  .optional();

export const brandingInputSchema = z
  .object({
    logoUrl: z
      .string()
      .trim()
      .max(2048)
      .refine(
        (value) => value === '' || isValidHttpUrl(value),
        'logoUrl deve ser uma URL http(s) válida.'
      )
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .optional(),
    primaryColor: z
      .string()
      .trim()
      .refine(
        (value) => value === '' || HEX_COLOR.test(value),
        'primaryColor deve estar no formato #RRGGBB.'
      )
      .transform((value) => (value === '' ? DEFAULT_PRIMARY_COLOR : value.toUpperCase()))
      .optional(),
    secondaryColor: nullableColor,
    portalTitle: nullableText(120),
    senderName: nullableText(120),
    senderEmail: nullableEmail,
    replyTo: nullableEmail,
    footerText: nullableText(500),
    supportEmail: nullableEmail,
  })
  .strict();

export type BrandingInput = z.infer<typeof brandingInputSchema>;

function safeString(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

function safeColor(value: unknown): string | null {
  return typeof value === 'string' && HEX_COLOR.test(value) ? value.toUpperCase() : null;
}

function safeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return EMAIL.test(normalized) ? normalized : null;
}

function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return isValidHttpUrl(trimmed) ? trimmed : null;
}

/** Tolerante para dados legados: ignora campos inválidos e aplica defaults. */
export function resolveBranding(raw: unknown): OrganizationBranding {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  return {
    logoUrl: safeUrl(source.logoUrl),
    primaryColor: safeColor(source.primaryColor) ?? DEFAULT_PRIMARY_COLOR,
    secondaryColor: safeColor(source.secondaryColor),
    portalTitle: safeString(source.portalTitle, 120),
    senderName: safeString(source.senderName, 120),
    senderEmail: safeEmail(source.senderEmail),
    replyTo: safeEmail(source.replyTo),
    footerText: safeString(source.footerText, 500),
    supportEmail: safeEmail(source.supportEmail),
  };
}

/**
 * Valida a entrada e faz merge sobre o branding atual (campos ausentes
 * preservam o valor atual; `null`/vazio limpa o campo).
 */
export function applyBrandingInput(
  current: unknown,
  input: unknown
): OrganizationBranding {
  const parsed = brandingInputSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const path = issue.path.join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    });
    throw new BrandingValidationError(issues);
  }
  const base = resolveBranding(current);
  const data = parsed.data;
  const next: OrganizationBranding = { ...base };
  if (data.logoUrl !== undefined) next.logoUrl = data.logoUrl;
  if (data.primaryColor !== undefined) next.primaryColor = data.primaryColor;
  if (data.secondaryColor !== undefined) next.secondaryColor = data.secondaryColor;
  if (data.portalTitle !== undefined) next.portalTitle = data.portalTitle;
  if (data.senderName !== undefined) next.senderName = data.senderName;
  if (data.senderEmail !== undefined) next.senderEmail = data.senderEmail;
  if (data.replyTo !== undefined) next.replyTo = data.replyTo;
  if (data.footerText !== undefined) next.footerText = data.footerText;
  if (data.supportEmail !== undefined) next.supportEmail = data.supportEmail;
  return next;
}

export function toPublicBranding(org: {
  nome: string;
  slug: string;
  branding?: unknown;
}): PublicOrganizationBranding {
  const branding = resolveBranding(org.branding);
  return {
    organizationName: org.nome,
    slug: org.slug,
    logoUrl: branding.logoUrl,
    primaryColor: branding.primaryColor,
    secondaryColor: branding.secondaryColor,
    portalTitle: branding.portalTitle ?? org.nome,
    footerText: branding.footerText,
    supportEmail: branding.supportEmail,
  };
}

export function formatSender(name: string | null, email: string): string {
  const safeName = (name ?? '').replace(/[\r\n<>"]/g, '').trim();
  return safeName ? `${safeName} <${email}>` : email;
}

export function resolveEmailSender(org: {
  nome: string;
  branding?: unknown;
}): { from: string | null; replyTo: string | null } {
  const branding = resolveBranding(org.branding);
  if (!branding.senderEmail) {
    return { from: null, replyTo: branding.replyTo };
  }
  return {
    from: formatSender(branding.senderName ?? org.nome, branding.senderEmail),
    replyTo: branding.replyTo ?? branding.senderEmail,
  };
}
