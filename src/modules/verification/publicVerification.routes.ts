import { Router } from 'express';
import { getPublicVerification } from './verification.controller';

const router = Router();

router.get('/verify/:token', getPublicVerification);

export default router;
