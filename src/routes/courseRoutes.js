import { Router } from 'express';
import {
  listPublicCourses,
  listCourses,
  createCourse,
  updateCourse,
  deleteCourse,
  approveOrRejectCourse,
} from '../controllers/courseController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { createCourseSchema, updateCourseSchema } from '../validators/academicValidators.js';

const router = Router();

router.get('/public', listPublicCourses);

router.use(authenticate);

router.get('/', listCourses);
router.post('/', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'TRAINER', 'HR'), validateBody(createCourseSchema), createCourse);
router.patch('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'TRAINER'), validateBody(updateCourseSchema), updateCourse);
router.patch('/:id/approval', authorizeRoles('SUPER_ADMIN', 'ADMIN'), approveOrRejectCourse);
router.delete('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN'), deleteCourse);

export default router;
