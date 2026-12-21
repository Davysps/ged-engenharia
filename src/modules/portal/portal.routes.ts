import { Router } from 'express';
import { verifyToken } from '../../middlewares/auth.middleware';
import { upload } from '../../middlewares/upload';
import {
  acknowledgePortalGrd,
  decidePortalApproval,
  getPortalDocument,
  listPortalContracts,
  listPortalInbox,
  streamPortalEvents,
} from './portal.controller';

const router = Router();

router.use(verifyToken);

router.get('/contracts', listPortalContracts);
router.get('/inbox', listPortalInbox);
router.post('/inbox/grd/:recipientId/acknowledge', acknowledgePortalGrd);
router.get('/documents/:documentId', getPortalDocument);
router.post('/approvals/:id/action', upload.single('commentedFile'), decidePortalApproval);
router.get('/events', streamPortalEvents);

export default router;
