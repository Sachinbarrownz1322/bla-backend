import { Router } from 'express';
import { getFeeQuote, recordFeePayment, getStudentFeeHistory, decideRefundOrCancellation } from '../controllers/feeController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';

const router = Router();
router.use(authenticate);

router.get('/quote', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'STUDENT'), getFeeQuote);
router.post('/record', authorizeRoles('SUPER_ADMIN', 'ADMIN'), recordFeePayment);
router.post('/:ledgerId/refund-decision', authorizeRoles('SUPER_ADMIN', 'ADMIN'), decideRefundOrCancellation);
router.get('/me', authorizeRoles('STUDENT', 'ADMIN', 'SUPER_ADMIN'), getStudentFeeHistory);
router.get('/student/:studentId', authorizeRoles('SUPER_ADMIN', 'ADMIN'), getStudentFeeHistory);

export default router;
