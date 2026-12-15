import { createHash, randomBytes } from 'node:crypto';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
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

let sesProvider: SesMailProvider | null = null;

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
        FromEmailAddress: this.fromAddress,
        Destination: { ToAddresses: [message.to] },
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
