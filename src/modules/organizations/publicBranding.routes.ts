import { Router } from 'express';
import { getPublicOrganizationBranding } from './organizationBranding.controller';

const router = Router();

router.get('/branding/:slug', getPublicOrganizationBranding);

export default router;
