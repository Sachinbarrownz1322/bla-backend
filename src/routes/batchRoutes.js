import { Router } from 'express';
import {
  listBatches,
  getBatchById,
  createBatch,
  updateBatch,
  deleteBatch,
  enrollStudentInBatch,
  updateEnrollmentStatus,
  bulkEnrollStudents,
  bulkRemoveStudents,
  approveOrRejectBatch,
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
router.post('/', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), validateBody(createBatchSchema), createBatch);
router.patch('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN'), validateBody(updateBatchSchema), updateBatch);
router.patch('/:id/approval', authorizeRoles('SUPER_ADMIN', 'ADMIN'), approveOrRejectBatch);
router.delete('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN'), deleteBatch);
router.post('/:id/enroll', authorizeRoles('SUPER_ADMIN', 'ADMIN'), validateBody(enrollStudentSchema), enrollStudentInBatch);
router.post('/:id/bulk-enroll', authorizeRoles('SUPER_ADMIN', 'ADMIN'), bulkEnrollStudents);
router.post('/:id/bulk-remove', authorizeRoles('SUPER_ADMIN', 'ADMIN'), bulkRemoveStudents);
router.patch(
  '/:id/students/:studentId',
  authorizeRoles('SUPER_ADMIN', 'ADMIN'),
  validateBody(updateEnrollmentStatusSchema),
  updateEnrollmentStatus
);

export default router;
