import { Router } from 'express';
import {
  listBatches,
  getBatchById,
  createBatch,
  updateBatch,
  enrollStudentInBatch,
  updateEnrollmentStatus,
} from '../controllers/batchController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import {
  createBatchSchema,
  updateBatchSchema,
  enrollStudentSchema,
  updateEnrollmentStatusSchema,
} from '../validators/academicValidators.js';

const router = Router();

router.use(authenticate);

router.get('/', listBatches);
router.get('/:id', getBatchById);
router.post('/', authorizeRoles('SUPER_ADMIN', 'ADMIN'), validateBody(createBatchSchema), createBatch);
router.patch('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN'), validateBody(updateBatchSchema), updateBatch);
router.post('/:id/enroll', authorizeRoles('SUPER_ADMIN', 'ADMIN'), validateBody(enrollStudentSchema), enrollStudentInBatch);
router.patch(
  '/:id/students/:studentId',
  authorizeRoles('SUPER_ADMIN', 'ADMIN'),
  validateBody(updateEnrollmentStatusSchema),
  updateEnrollmentStatus
);

export default router;
