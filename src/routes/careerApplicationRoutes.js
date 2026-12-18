import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { getCareerApplication, listCareerApplications, updateCareerApplicationStatus } from '../controllers/careerApplicationController.js';

const router = Router();
router.use(authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'));
router.get('/', listCareerApplications);
router.get('/:id', getCareerApplication);
router.patch('/:id/status', updateCareerApplicationStatus);
export default router;
