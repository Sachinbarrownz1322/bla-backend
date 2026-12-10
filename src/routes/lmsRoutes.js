import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import {
  lmsUpload,
  listLearningMaterials,
  createLearningMaterial,
  updateLearningMaterial,
  downloadLearningMaterial,
  listAssignments,
  createAssignment,
  submitAssignment,
  listAssignmentSubmissions,
  listMySubmissions,
  evaluateSubmission,
} from '../controllers/lmsController.js';

const router = Router();

router.use('/learning-materials', authenticate);
router.use('/assignments', authenticate);

router.get('/learning-materials', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'TRAINER', 'STUDENT'), listLearningMaterials);
router.post('/learning-materials', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'TRAINER'), lmsUpload.single('file'), createLearningMaterial);
router.patch('/learning-materials/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'TRAINER'), updateLearningMaterial);
router.get('/learning-materials/:id/download', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'TRAINER', 'STUDENT'), downloadLearningMaterial);

router.get('/assignments', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'TRAINER', 'STUDENT'), listAssignments);
router.post('/assignments', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'TRAINER'), createAssignment);
router.get('/assignments/my-submissions', authorizeRoles('STUDENT'), listMySubmissions);
router.post('/assignments/:id/submit', authorizeRoles('STUDENT'), lmsUpload.single('file'), submitAssignment);
router.get('/assignments/:id/submissions', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'TRAINER'), listAssignmentSubmissions);
router.patch('/submissions/:id/evaluate', authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN', 'TRAINER'), evaluateSubmission);

export default router;
