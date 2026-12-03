import { Router } from 'express';
import {
  markAttendance,
  getBatchAttendance,
  getMyAttendance,
  markAttendanceSchema,
} from '../controllers/attendanceController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

const router = Router();

router.use(authenticate);

router.post('/', authorizeRoles('TRAINER', 'ADMIN', 'SUPER_ADMIN'), validateBody(markAttendanceSchema), markAttendance);
router.get('/batch/:batchId', authorizeRoles('TRAINER', 'HR', 'ADMIN', 'SUPER_ADMIN'), getBatchAttendance);
router.get('/me', authorizeRoles('STUDENT', 'ADMIN', 'SUPER_ADMIN'), getMyAttendance);

export default router;
