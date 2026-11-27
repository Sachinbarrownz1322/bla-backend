import { Router } from 'express';
import {
  getTrainerDashboard,
  getTrainerBatches,
  getTrainerBatchStudents,
} from '../controllers/trainerController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';

const router = Router();

router.use(authenticate, authorizeRoles('TRAINER', 'ADMIN', 'SUPER_ADMIN'));

router.get('/dashboard', getTrainerDashboard);
router.get('/batches', getTrainerBatches);
router.get('/batches/:batchId/students', getTrainerBatchStudents);

export default router;
