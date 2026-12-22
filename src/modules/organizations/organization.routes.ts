import { Router } from 'express';
import {
  requireOrganizationMembership,
  verifyToken,
} from '../../middlewares/auth.middleware';
import {
  listUserOrganizations,
  createOrganization,
} from './organization.controller';
import {
  getOrganizationAiSettings,
  updateOrganizationAiSettings,
} from '../ai/organizationAi.controller';
import {
  getOrganizationBranding,
  updateOrganizationBranding,
} from './organizationBranding.controller';
import {
  dismissOrganizationOnboarding,
  getOrganizationOnboarding,
} from './organizationOnboarding.controller';

const router = Router();

router.use(verifyToken);

router.get('/', listUserOrganizations);
router.post('/', createOrganization);

// Fase 6.1: branding white-label por organização (leitura: membros; escrita: ORG_ADMIN)
router.get(
  '/:organizationId/branding',
  requireOrganizationMembership,
  getOrganizationBranding
);
router.put(
  '/:organizationId/branding',
  requireOrganizationMembership,
  updateOrganizationBranding
);

// Fase 6.3: onboarding wizard da organização (leitura: membros; dispensa: ORG_ADMIN)
router.get(
  '/:organizationId/onboarding',
  requireOrganizationMembership,
  getOrganizationOnboarding
);
router.post(
  '/:organizationId/onboarding/dismiss',
  requireOrganizationMembership,
  dismissOrganizationOnboarding
);

// Fase 5.1: feature flag/orçamento de IA no escopo da organização
router.get(
  '/:organizationId/ai-settings',
  requireOrganizationMembership,
  getOrganizationAiSettings
);
router.patch(
  '/:organizationId/ai-settings',
  requireOrganizationMembership,
  updateOrganizationAiSettings
);

export default router;
