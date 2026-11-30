import { Router } from 'express';
import {
  getStudentDashboard,
  getStudentProfile,
  updateStudentProfile,
  getStudentBatches,
  getStudentDocuments,
  uploadStudentDocument,
  downloadStudentDocument,
  deleteStudentDocument,
  updateStudentProfileSchema,
} from '../controllers/studentController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { handleDocumentUpload } from '../middleware/uploadDocument.js';

const router = Router();

router.use(authenticate, authorizeRoles('STUDENT', 'ADMIN', 'SUPER_ADMIN'));

router.get('/dashboard', getStudentDashboard);
router.get('/profile', getStudentProfile);
router.patch('/profile', validateBody(updateStudentProfileSchema), updateStudentProfile);
router.get('/batches', getStudentBatches);
router.get('/documents', getStudentDocuments);
router.post('/documents', handleDocumentUpload, uploadStudentDocument);
router.get('/documents/:id/download', downloadStudentDocument);
router.delete('/documents/:id', deleteStudentDocument);

export default router;
