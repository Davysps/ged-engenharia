import { createHash, randomBytes } from 'node:crypto';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Fase 6.1: remetente white-label da organização (fallback global do provedor). */
  from?: string;
  replyTo?: string | null;
}

export interface MailProvider {
  name: string;
  send(message: MailMessage): Promise<void>;
}

export class NoopMailProvider implements MailProvider {
  name = 'noop';

  async send(message: MailMessage): Promise<void> {
    console.warn('[MailProvider:noop] E-mail não enviado (provedor não configurado).');
    console.warn('[MailProvider:noop] Para:', message.to);
    console.warn('[MailProvider:noop] Assunto:', message.subject);
    console.warn('[MailProvider:noop] Link de convite deve ser compartilhado manualmente pelo admin.');
  }
}

/**
 * Fallback pela mesma interface (DEC-015): Resend HTTP API. Usado quando
 * MAIL_PROVIDER=resend e as credenciais estão configuradas. O envio real
 * depende da chave; em testes o provider é injetado no processador da fila.
 */
export class ResendMailProvider implements MailProvider {
  name = 'resend';

  private apiKey: string;
  private fromAddress: string;
  private endpoint: string;

  constructor() {
    const apiKey = process.env.RESEND_API_KEY ?? '';
    const fromAddress = process.env.RESEND_FROM_ADDRESS ?? process.env.SES_FROM_ADDRESS ?? '';
    if (!apiKey) {
      throw new Error('RESEND_API_KEY não definido nas variáveis de ambiente.');
    }
    if (!fromAddress) {
      throw new Error('RESEND_FROM_ADDRESS (ou SES_FROM_ADDRESS) não definido nas variáveis de ambiente.');
    }
    this.apiKey = apiKey;
    this.fromAddress = fromAddress;
    this.endpoint = process.env.RESEND_API_URL ?? 'https://api.resend.com/emails';
  }

  async send(message: MailMessage): Promise<void> {
    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: message.from ?? this.fromAddress,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      }),
    });

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw new Error(
        `Resend respondeu ${response.status}${details ? `: ${details.slice(0, 300)}` : ''}`
      );
    }
  }
}

let sesProvider: SesMailProvider | null = null;
let resendProvider: ResendMailProvider | null = null;

export class SesMailProvider implements MailProvider {
  name = 'ses';

  private client: any;
  private fromAddress: string;

  constructor() {
    // Lazy import — o SDK só carrega se o provedor for instanciado.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');
    this.client = new SESv2Client({ region: process.env.AWS_REGION ?? 'us-east-1' });
    this.fromAddress = process.env.SES_FROM_ADDRESS ?? '';
    if (!this.fromAddress) {
      throw new Error('SES_FROM_ADDRESS não definido nas variáveis de ambiente.');
    }
  }

  async send(message: MailMessage): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SendEmailCommand } = require('@aws-sdk/client-sesv2');
    await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: message.from ?? this.fromAddress,
        Destination: { ToAddresses: [message.to] },
        ...(message.replyTo ? { ReplyToAddresses: [message.replyTo] } : {}),
        Content: {
          Simple: {
            Subject: { Data: message.subject, Charset: 'UTF-8' },
            Body: {
              Text: { Data: message.text, Charset: 'UTF-8' },
              Html: { Data: message.html, Charset: 'UTF-8' },
            },
          },
        },
      })
    );
  }
}

export function getMailProvider(): MailProvider {
  const provider = process.env.MAIL_PROVIDER?.toLowerCase();
  if (provider === 'ses') {
    if (!sesProvider) sesProvider = new SesMailProvider();
    return sesProvider;
  }
  if (provider === 'resend') {
    if (!resendProvider) resendProvider = new ResendMailProvider();
    return resendProvider;
  }
  if (provider === 'noop') {
    return new NoopMailProvider();
  }
  // Default: noop com aviso explícito para que fique claro no log.
  console.warn(
    '[MailProvider] MAIL_PROVIDER não configurado ou desconhecido; usando noop (e-mail não enviado).'
  );
  return new NoopMailProvider();
}

/**
 * Gera um token seguro (base64url, 32 bytes) e seu hash SHA-256 hex.
 * O token é o que vai no link/email; o hash é o que armazenamos no banco.
 */
export function generateInvitationToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  return { token, tokenHash };
}
