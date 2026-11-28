import { Router } from 'express';
import {
  listAssessments,
  createAssessment,
  updateAssessment,
  deleteAssessment,
  getAssessmentDetails,
  addQuestions,
  deleteQuestion,
  startAssessment,
  saveAnswer,
  logProctorEvent,
  submitAssessment,
  getAssessmentSubmissions,
} from '../controllers/assessmentController.js';
import {
  createAssessmentSchema,
  updateAssessmentSchema,
  addQuestionsSchema,
  saveAnswerSchema,
  proctorFlagSchema,
  submitAssessmentSchema,
} from '../validators/assessmentValidators.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

const router = Router();

router.use(authenticate);

// Shared listing & details (role-scoped inside controller)
router.get('/', listAssessments);
router.get('/:id', getAssessmentDetails);

// Authoring & management (Admin + Trainer)
router.post(
  '/',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER'),
  validateBody(createAssessmentSchema),
  createAssessment
);
router.delete('/:id', authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER'), deleteAssessment);
router.patch(
  '/:id',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER'),
  validateBody(updateAssessmentSchema),
  updateAssessment
);
router.post(
  '/:id/questions',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER'),
  validateBody(addQuestionsSchema),
  addQuestions
);
router.delete(
  '/:id/questions/:questionId',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER'),
  deleteQuestion
);
router.get(
  '/:id/submissions',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'TRAINER'),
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
