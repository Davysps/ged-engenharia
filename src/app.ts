import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors'; 
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import authRoutes from './modules/auth/auth.routes';
import projectRoutes from './modules/projects/project.routes';
import documentRoutes from './modules/documents/document.routes'; 
import approvalRoutes from './modules/approvals/approval.routes';
import { transmittalRoutes } from './modules/transmittals/transmittal.routes';
import dashboardRoutes from './modules/dashboard/dashboard.routes';
import managementRoutes from './modules/management/management.routes';
import planningRoutes from './modules/planning/planning.routes';
import timesheetRoutes from './modules/timesheets/timesheet.routes';
import auditRoutes from './modules/audit/audit.routes';
import organizationRoutes from './modules/organizations/organization.routes';
import clientRoutes from './modules/clients/client.routes';
import contractRoutes from './modules/contracts/contract.routes';
import invitationRoutes from './modules/clients/invitation.routes';
import portalRoutes from './modules/portal/portal.routes';
import documentTypeRoutes from './modules/documentTypes/documentType.routes';
import workflowTemplateRoutes from './modules/workflowTemplates/workflowTemplate.routes';
import webhookRoutes from './modules/webhooks/webhook.routes';
import aiRoutes from './modules/ai/ai.routes';
import internalRoutes from './modules/internal/internal.routes';
import publicBrandingRoutes from './modules/organizations/publicBranding.routes';
import verificationRoutes from './modules/verification/verification.routes';
import publicVerificationRoutes from './modules/verification/publicVerification.routes';
import collaborationRoutes from './modules/collaboration/collaboration.routes';

dotenv.config();

export function createApp() {
  const app = express();
  const isProduction = process.env.NODE_ENV === 'production';
  const isTest = process.env.NODE_ENV === 'test';

  const trustProxyHopsRaw = process.env.TRUST_PROXY_HOPS ?? '0';
  if (!/^\d+$/.test(trustProxyHopsRaw)) {
    throw new Error('TRUST_PROXY_HOPS deve ser um nÃºmero inteiro nÃ£o negativo.');
  }
  app.set('trust proxy', Number(trustProxyHopsRaw));
  app.set('query parser', 'simple');

  app.use(helmet({
    strictTransportSecurity: isProduction
      ? { maxAge: 31_536_000, includeSubDomains: true }
      : false,
    contentSecurityPolicy: {
      directives: {
        'upgrade-insecure-requests': isProduction ? [] : null,
      },
    },
  }));

  const developmentOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173'];
  const configuredOrigins = process.env.CORS_ORIGINS?.split(',').map((origin) => origin.trim()).filter(Boolean);
  const allowedOrigins = new Set(configuredOrigins ?? (
    isProduction ? [] : developmentOrigins
  ));

  for (const origin of allowedOrigins) {
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new Error(`CORS_ORIGINS contÃ©m uma origem invÃ¡lida: ${origin}`);
    }
    if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.origin !== origin) {
      throw new Error(`CORS_ORIGINS deve conter origens HTTP(S) sem caminhos: ${origin}`);
    }
  }

  app.use(cors({
    // O refresh token vai em cookie HttpOnly (path=/auth), entÃ£o o browser sÃ³
    // envia/recebe o cookie com credenciais. Com `credentials: true` o cors
    // reflete a origem permitida e envia `Access-Control-Allow-Credentials`.
    origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)),
    credentials: true,
    optionsSuccessStatus: 204,
    maxAge: 600,
  }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  if (!isTest) {
    const apiRateLimit = rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Muitas requisiÃ§Ãµes. Aguarde antes de tentar novamente.' },
    });

    const loginRateLimit = rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 10,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Muitas tentativas de login. Aguarde antes de tentar novamente.' },
    });

    app.use('/auth', loginRateLimit);
    app.use(apiRateLimit);
  }

  app.use('/auth', authRoutes);
  app.use('/projects', projectRoutes);
  app.use('/documents', documentRoutes); 
  app.use('/approvals', approvalRoutes);
  app.use(transmittalRoutes);
  app.use('/dashboard', dashboardRoutes);

  // Ã‰pico 6: GestÃ£o de UsuÃ¡rios e Disciplinas
  app.use('/management', managementRoutes);

  // Ã‰pico 7: MÃ³dulo de Planejamento e CoordenaÃ§Ã£o (Pacotes de Trabalho)
  app.use('/planning', planningRoutes);

  // Ã‰pico 9: MÃ³dulo de Apontamento de Horas (Timesheet)
  app.use('/timesheets', timesheetRoutes);

  // Ã‰pico 12: Trilha de Auditoria (Data Room & Audit Logs)
  app.use('/audit-logs', auditRoutes);

  // ADR-009: GestÃ£o de OrganizaÃ§Ãµes Assinantes (Tenant SaaS)
  app.use('/organizations', organizationRoutes);

  // Fase 1A: Carteira de clientes da consultoria (organization-scoped)
  app.use('/clients', clientRoutes);

  // Fase 4.4: Webhooks de saÃ­da por contrato e jobs internos (outbox/webhooks)
  app.use('/contracts/:contractId/webhooks', webhookRoutes);
  app.use('/internal', internalRoutes);

  // Fase 5.1: Gateway de IA por contrato (feature flag, orÃ§amento e uso)
  app.use('/contracts/:contractId/ai', aiRoutes);

  // Fase 6.4: colaboracao em tempo real (comentarios + presenca SSE)
  app.use('/contracts/:contractId/collaboration', collaborationRoutes);

  // Fase 6.1: branding pÃºblico white-label por slug (login/portal)
  // Fase 6.1/6.2: rotas publicas (branding por slug e verificacao por QR)
  app.use('/public', publicBrandingRoutes);
  app.use('/public', publicVerificationRoutes);

  // Fase 6.2: geracao autenticada de verificacao/QR por documento
  app.use(verificationRoutes);

  // Fase 1A: Contratos da consultoria (pertencem a um Client da organizaÃ§Ã£o)
  app.use('/contracts', contractRoutes);

  // Convites pÃºblicos do portal do cliente (prÃ©-visualizaÃ§Ã£o e aceite)
  app.use('/invitations', invitationRoutes);
  app.use('/portal', portalRoutes);

  // Fase 3.2: Tipos de documento e metadados dinÃ¢micos (Document Control 2.0)
  app.use('/document-types', documentTypeRoutes);

  // Fase 4.1: Templates de workflow configurÃ¡veis por contrato/tipo
  app.use('/workflow-templates', workflowTemplateRoutes);

  return app;
}

