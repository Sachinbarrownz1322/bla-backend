import { Router } from 'express';
import {
  getTrainerDashboard,
  getTrainerBatches,
  getTrainerBatchStudents,
  getTrainerStudentDocuments,
  reviewTrainerStudentDocument,
  downloadStudentDocumentForStaff,
} from '../controllers/trainerController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';

const router = Router();

router.use(authenticate, authorizeRoles('TRAINER', 'ADMIN', 'SUPER_ADMIN'));

router.get('/dashboard', getTrainerDashboard);
router.get('/batches', getTrainerBatches);
router.get('/batches/:batchId/students', getTrainerBatchStudents);
router.get('/documents', getTrainerStudentDocuments);
router.get('/documents/:id/download', downloadStudentDocumentForStaff);
router.patch('/documents/:id/status', reviewTrainerStudentDocument);

export default router;
