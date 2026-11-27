import { Router } from 'express';
import {
  listResults,
  listCertificates,
  issueCertificate,
  revokeCertificate,
} from '../controllers/certificateController.js';
import {
  issueCertificateSchema,
  revokeCertificateSchema,
} from '../validators/certificateValidators.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

const router = Router();

router.use(authenticate);

// Results (role-scoped in controller: Admin, Trainer, Student)
router.get('/results', listResults);

// Certificates
router.get('/', authorizeRoles('ADMIN', 'SUPER_ADMIN', 'STUDENT'), listCertificates);
router.post(
  '/',
  authorizeRoles('ADMIN', 'SUPER_ADMIN'),
  validateBody(issueCertificateSchema),
  issueCertificate
);
router.patch(
  '/:id/revoke',
  authorizeRoles('ADMIN', 'SUPER_ADMIN'),
  validateBody(revokeCertificateSchema),
  revokeCertificate
);

export default router;
