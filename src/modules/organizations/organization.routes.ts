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

const router = Router();

router.use(verifyToken);

router.get('/', listUserOrganizations);
router.post('/', createOrganization);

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
