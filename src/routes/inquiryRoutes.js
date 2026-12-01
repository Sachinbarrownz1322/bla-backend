import { Router } from 'express';
import {
  listInquiries,
  updateInquiry,
  deleteInquiry,
  updateInquirySchema,
} from '../controllers/inquiryController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

const router = Router();

router.use(authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN'));

router.get('/', listInquiries);
router.patch('/:id', validateBody(updateInquirySchema), updateInquiry);
router.delete('/:id', deleteInquiry);

export default router;
