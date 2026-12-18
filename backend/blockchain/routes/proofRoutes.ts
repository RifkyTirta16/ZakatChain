import { Router } from 'express';
import { getOrphanProofs, updateProofStatus } from '../controllers/proofController.js';
import { authenticate, authorize } from '../middleware/auth.js';

const router = Router();

router.get('/orphans', authenticate, authorize(['ADMIN', 'AUDITOR']), getOrphanProofs);
router.patch('/verify/:id', authenticate, authorize(['ADMIN', 'AUDITOR']), updateProofStatus);

export default router;
