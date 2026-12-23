import { Router } from 'express';
import { requireContractMembership, verifyToken } from '../../middlewares/auth.middleware';
import {
  createCollaborationComment,
  deleteCollaborationComment,
  listCollaborationComments,
  streamCollaborationEvents,
  updateCollaborationComment,
} from './collaboration.controller';

const router = Router({ mergeParams: true });

router.use(verifyToken, requireContractMembership);

router.get('/comments', listCollaborationComments);
router.post('/comments', createCollaborationComment);
router.patch('/comments/:commentId', updateCollaborationComment);
router.delete('/comments/:commentId', deleteCollaborationComment);
router.get('/events', streamCollaborationEvents);

export default router;
