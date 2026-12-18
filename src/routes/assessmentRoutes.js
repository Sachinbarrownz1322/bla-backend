import { Router } from 'express';
import {
  listAssessments,
  createAssessment,
  updateAssessment,
  deleteAssessment,
  getAssessmentDetails,
  addQuestions,
  deleteQuestion,
  updateQuestion,
  startAssessment,
  saveAnswer,
  logProctorEvent,
  submitAssessment,
  getAssessmentSubmissions,
  getAssessmentByShareToken,
  generateAssessmentShareLink,
  revokeAssessmentShareLink,
  setAssessmentAvailability,
  startAssessmentByShareToken,
} from '../controllers/assessmentController.js';
import {
  createAssessmentSchema,
  updateAssessmentSchema,
  addQuestionsSchema,
  saveAnswerSchema,
  proctorFlagSchema,
  submitAssessmentSchema,
  updateQuestionSchema,
  availabilitySchema,
} from '../validators/assessmentValidators.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

const router = Router();

// Share-link resolution is public, but starting/submitting remains authenticated.
router.get('/share/:token', getAssessmentByShareToken);

router.use(authenticate);

router.post('/share/:token/start', authorizeRoles('STUDENT'), startAssessmentByShareToken);

// Shared listing & details (role-scoped inside controller)
router.get('/', listAssessments);
router.get('/:id', getAssessmentDetails);

// Authoring & management (Admin + HR + Trainer)
router.post(
  '/',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER', 'HR'),
  validateBody(createAssessmentSchema),
  createAssessment
);
router.delete('/:id', authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER', 'HR'), deleteAssessment);
router.patch(
  '/:id',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER', 'HR'),
  validateBody(updateAssessmentSchema),
  updateAssessment
);
router.patch(
  '/:id/availability',
  authorizeRoles('ADMIN', 'SUPER_ADMIN'),
  validateBody(availabilitySchema),
  setAssessmentAvailability
);
router.post(
  '/:id/share-link',
  authorizeRoles('ADMIN', 'SUPER_ADMIN'),
  generateAssessmentShareLink
);
router.delete(
  '/:id/share-link',
  authorizeRoles('ADMIN', 'SUPER_ADMIN'),
  revokeAssessmentShareLink
);
router.post(
  '/:id/questions',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER', 'HR'),
  validateBody(addQuestionsSchema),
  addQuestions
);
router.delete(
  '/:id/questions/:questionId',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER', 'HR'),
  deleteQuestion
);
router.patch(
  '/:id/questions/:questionId',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER', 'HR'),
  validateBody(updateQuestionSchema),
  updateQuestion
);
router.get(
  '/:id/submissions',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER', 'HR'),
  getAssessmentSubmissions
);

// Student Exam Execution Engine
router.post('/:id/start', authorizeRoles('STUDENT'), startAssessment);
router.patch(
  '/:id/answer',
  authorizeRoles('STUDENT'),
  validateBody(saveAnswerSchema),
  saveAnswer
);
router.post(
  '/:id/proctor',
  authorizeRoles('STUDENT'),
  validateBody(proctorFlagSchema),
  logProctorEvent
);
router.post(
  '/:id/submit',
  authorizeRoles('STUDENT'),
  validateBody(submitAssessmentSchema),
  submitAssessment
);

export default router;
