import { Router } from 'express';
import {
  getStudentDashboard,
  getStudentProfile,
  updateStudentProfile,
  getStudentBatches,
  getStudentDocuments,
  updateStudentProfileSchema,
} from '../controllers/studentController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

const router = Router();

router.use(authenticate, authorizeRoles('STUDENT', 'ADMIN', 'SUPER_ADMIN'));

router.get('/dashboard', getStudentDashboard);
router.get('/profile', getStudentProfile);
router.patch('/profile', validateBody(updateStudentProfileSchema), updateStudentProfile);
router.get('/batches', getStudentBatches);
router.get('/documents', getStudentDocuments);

export default router;
