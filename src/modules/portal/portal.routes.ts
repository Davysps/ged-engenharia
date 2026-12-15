import { Router } from 'express';
import { verifyToken } from '../../middlewares/auth.middleware';
import { listPortalContracts } from './portal.controller';

const router = Router();

router.use(verifyToken);

router.get('/contracts', listPortalContracts);

export default router;
