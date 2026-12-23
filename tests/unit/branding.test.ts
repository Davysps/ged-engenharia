import { describe, expect, it } from 'vitest';
import {
  BrandingValidationError,
  DEFAULT_PRIMARY_COLOR,
  applyBrandingInput,
  formatSender,
  resolveBranding,
  resolveEmailSender,
  toPublicBranding,
} from '../../src/lib/branding';

describe('Branding lib (Fase 6.1)', () => {
  it('resolveBranding aplica defaults e ignora dados legados inválidos', () => {
    expect(resolveBranding(null)).toEqual({
      logoUrl: null,
      primaryColor: DEFAULT_PRIMARY_COLOR,
      secondaryColor: null,
      portalTitle: null,
      senderName: null,
      senderEmail: null,
      replyTo: null,
      footerText: null,
      supportEmail: null,
    });

    const sanitized = resolveBranding({
      logoUrl: 'javascript:alert(1)',
      primaryColor: 'red',
      secondaryColor: '#00aa11',
      portalTitle: '  Portal X  ',
      senderName: 123,
      senderEmail: 'NAO-E-EMAIL',
      replyTo: 'reply@exemplo.com',
      footerText: 'x'.repeat(900),
      supportEmail: 'suporte@exemplo.com',
    });
    expect(sanitized.logoUrl).toBeNull();
    expect(sanitized.primaryColor).toBe(DEFAULT_PRIMARY_COLOR);
    expect(sanitized.secondaryColor).toBe('#00AA11');
    expect(sanitized.portalTitle).toBe('Portal X');
    expect(sanitized.senderName).toBeNull();
    expect(sanitized.senderEmail).toBeNull();
    expect(sanitized.replyTo).toBe('reply@exemplo.com');
    expect(sanitized.footerText).toHaveLength(500);
    expect(sanitized.supportEmail).toBe('suporte@exemplo.com');
  });

  it('applyBrandingInput faz merge parcial e normaliza campos', () => {
    const base = applyBrandingInput(null, {
      logoUrl: 'https://cdn.exemplo.com/logo.png',
      primaryColor: '#aa00ff',
      portalTitle: 'Portal do Cliente',
      senderName: 'Engenharia Alfa',
      senderEmail: 'Docs@Alfa.com.br',
      replyTo: 'resposta@alfa.com.br',
      footerText: 'Rodapé institucional',
      supportEmail: 'suporte@alfa.com.br',
    });
    expect(base).toEqual({
      logoUrl: 'https://cdn.exemplo.com/logo.png',
      primaryColor: '#AA00FF',
      secondaryColor: null,
      portalTitle: 'Portal do Cliente',
      senderName: 'Engenharia Alfa',
      senderEmail: 'docs@alfa.com.br',
      replyTo: 'resposta@alfa.com.br',
      footerText: 'Rodapé institucional',
      supportEmail: 'suporte@alfa.com.br',
    });

    const partial = applyBrandingInput(base, { primaryColor: '' });
    expect(partial.primaryColor).toBe(DEFAULT_PRIMARY_COLOR);
    expect(partial.portalTitle).toBe('Portal do Cliente');

    const cleared = applyBrandingInput(partial, {
      portalTitle: '',
      senderEmail: null,
      logoUrl: null,
    });
    expect(cleared.portalTitle).toBeNull();
    expect(cleared.senderEmail).toBeNull();
    expect(cleared.logoUrl).toBeNull();
  });

  it('rejeita entradas inválidas com BrandingValidationError', () => {
    const invalidInputs: Array<Record<string, unknown>> = [
      { primaryColor: 'azul' },
      { secondaryColor: '#12345' },
      { logoUrl: 'ftp://exemplo.com/logo.png' },
      { logoUrl: 'https://user:pass@exemplo.com/logo.png' },
      { senderEmail: 'invalido' },
      { replyTo: 'a b@exemplo.com' },
      { supportEmail: 'x@' },
      { portalTitle: 'x'.repeat(121) },
      { footerText: 'x'.repeat(501) },
      { campoDesconhecido: true },
    ];
    for (const input of invalidInputs) {
      expect(() => applyBrandingInput(null, input)).toThrow(BrandingValidationError);
    }
    try {
      applyBrandingInput(null, { primaryColor: 'azul', senderEmail: 'x' });
      throw new Error('deveria falhar');
    } catch (error) {
      expect(error).toBeInstanceOf(BrandingValidationError);
      const brandingError = error as BrandingValidationError;
      expect(brandingError.code).toBe('BRANDING_INVALID');
      expect(brandingError.issues.some((issue) => issue.includes('primaryColor'))).toBe(true);
      expect(brandingError.issues.some((issue) => issue.includes('senderEmail'))).toBe(true);
    }
  });

  it('toPublicBranding expõe apenas campos públicos', () => {
    const publicBranding = toPublicBranding({
      nome: 'Alfa Engenharia',
      slug: 'alfa',
      branding: {
        logoUrl: 'https://cdn.exemplo.com/logo.png',
        primaryColor: '#112233',
        secondaryColor: '#445566',
        portalTitle: 'Portal Alfa',
        senderName: 'Remetente Interno',
        senderEmail: 'interno@alfa.com.br',
        replyTo: 'reply@alfa.com.br',
        footerText: 'Rodapé',
        supportEmail: 'suporte@alfa.com.br',
      },
    });
    expect(publicBranding).toEqual({
      organizationName: 'Alfa Engenharia',
      slug: 'alfa',
      logoUrl: 'https://cdn.exemplo.com/logo.png',
      primaryColor: '#112233',
      secondaryColor: '#445566',
      portalTitle: 'Portal Alfa',
      footerText: 'Rodapé',
      supportEmail: 'suporte@alfa.com.br',
    });
    expect(JSON.stringify(publicBranding)).not.toContain('interno@alfa.com.br');
    expect(JSON.stringify(publicBranding)).not.toContain('reply@alfa.com.br');

    const fallbackTitle = toPublicBranding({ nome: 'Beta', slug: 'beta', branding: null });
    expect(fallbackTitle.portalTitle).toBe('Beta');
    expect(fallbackTitle.primaryColor).toBe(DEFAULT_PRIMARY_COLOR);
  });

  it('formatSender e resolveEmailSender sanitizam e fazem fallback', () => {
    expect(formatSender(null, 'a@b.com')).toBe('a@b.com');
    expect(formatSender('  ', 'a@b.com')).toBe('a@b.com');
    const sanitized = formatSender('Nome\r\n<malicioso>', 'a@b.com');
    expect(sanitized).toBe('Nomemalicioso <a@b.com>');
    expect(sanitized.split(' <')[0]).not.toMatch(/[\r\n<>"]/);

    expect(
      resolveEmailSender({ nome: 'Org Sem Remetente', branding: { senderName: 'X' } })
    ).toEqual({ from: null, replyTo: null });

    expect(
      resolveEmailSender({
        nome: 'Org Nome',
        branding: { senderEmail: 'docs@org.com' },
      })
    ).toEqual({
      from: 'Org Nome <docs@org.com>',
      replyTo: 'docs@org.com',
    });

    expect(
      resolveEmailSender({
        nome: 'Org Nome',
        branding: {
          senderName: 'Equipe Docs',
          senderEmail: 'docs@org.com',
          replyTo: 'reply@org.com',
        },
      })
    ).toEqual({
      from: 'Equipe Docs <docs@org.com>',
      replyTo: 'reply@org.com',
    });
  });
});
