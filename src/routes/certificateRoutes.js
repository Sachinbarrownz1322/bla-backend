import { Router } from 'express';
import mongoose from 'mongoose';
import {
  listResults,
  listCertificates,
  searchStudentsForCertificate,
  getCertificateHistoryByEmail,
  sendCertificateOtp,
  verifyCertificateOtp,
  issueCertificate,
  updateCertificate,
  softDeleteCertificate,
  restoreDeletedCertificate,
  revokeCertificate,
  retryCertificateNotification,
  getCertificateAdminSettings,
  updateManualMode,
  updateCertificateTemplate,
  issueManualStudentCertificate,
} from '../controllers/certificateController.js';
import { issueManualStudentCertificateSchema, updateCertificateSettingsSchema, updateCertificateTemplateSchema } from '../validators/certificateAdminValidators.js';
import {
  sendCertificateOtpSchema,
  verifyCertificateOtpSchema,
  issueCertificateSchema,
  updateCertificateSchema,
  revokeCertificateSchema,
} from '../validators/certificateValidators.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

const router = Router();

router.use(authenticate);
router.param('id', (req, res, next, id) => {
  if (!mongoose.isObjectIdOrHexString(id)) {
    return res.status(400).json({ success: false, message: 'Select a valid certificate record.' });
  }
  return next();
});

router.get('/admin-settings', authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'), getCertificateAdminSettings);
router.patch('/manual-mode', authorizeRoles('ADMIN', 'SUPER_ADMIN'), validateBody(updateCertificateSettingsSchema), updateManualMode);
router.put('/template', authorizeRoles('ADMIN', 'SUPER_ADMIN'), validateBody(updateCertificateTemplateSchema), updateCertificateTemplate);
router.post('/manual-student', authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'), validateBody(issueManualStudentCertificateSchema), issueManualStudentCertificate);

// Results (role-scoped in controller: Admin, Trainer, Student)
router.get('/results', authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR', 'TRAINER', 'STUDENT'), listResults);

// Certificates
router.get('/students', authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'), searchStudentsForCertificate);
router.get('/history-by-email', authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'), getCertificateHistoryByEmail);
router.post(
  '/send-otp',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'),
  validateBody(sendCertificateOtpSchema),
  sendCertificateOtp
);
router.post(
  '/verify-otp',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'),
  validateBody(verifyCertificateOtpSchema),
  verifyCertificateOtp
);
router.get('/', authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR', 'STUDENT'), listCertificates);
router.post(
  '/',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'),
  validateBody(issueCertificateSchema),
  issueCertificate
);
router.patch(
  '/:id',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'),
  validateBody(updateCertificateSchema),
  updateCertificate
);
router.delete(
  '/:id',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'),
  softDeleteCertificate
);
router.patch(
  '/:id/restore',
  authorizeRoles('ADMIN', 'SUPER_ADMIN'),
  restoreDeletedCertificate
);
router.patch(
  '/:id/revoke',
  authorizeRoles('ADMIN', 'SUPER_ADMIN'),
  validateBody(revokeCertificateSchema),
  revokeCertificate
);
router.post(
  '/:id/retry-notification',
  authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'),
  retryCertificateNotification
);

export default router;
