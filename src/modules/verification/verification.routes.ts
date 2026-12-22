import { Router } from 'express';
import {
  requireContractMembership,
  verifyToken,
} from '../../middlewares/auth.middleware';
import { getDocumentVerification } from './verification.controller';

const router = Router();

router.get(
  '/contracts/:contractId/documents/:documentId/verification',
  verifyToken,
  requireContractMembership,
  getDocumentVerification
);

export default router;
