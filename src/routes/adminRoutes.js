import { Router } from 'express';
import {
  getAdminDashboardStats,
  getPlatformAnalytics,
  listUsers,
  sendStaffOtp,
  verifyStaffOtp,
  createStaffUser,
  updateUser,
  toggleUserActive,
  updateSuperAdminAccessEmail,
  listOTRProfiles,
  verifyOTRProfile,
  updateOTRProfile,
  verifyOTRMobile,
  listRoles,
  listAuditLogs,
  sendStaffOtpSchema,
  verifyStaffOtpSchema,
  createStaffSchema,
  updateUserSchema,
  updateAccessEmailSchema,
  verifyOTRSchema,
} from '../controllers/adminController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { getEmailHealthStatus } from '../utils/messaging.js';

const router = Router();

router.use(authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN'));

router.get('/dashboard/stats', getAdminDashboardStats);
router.get('/analytics', getPlatformAnalytics);
router.get('/users', listUsers);
router.post('/users/staff/send-otp', validateBody(sendStaffOtpSchema), sendStaffOtp);
router.post('/users/staff/verify-otp', validateBody(verifyStaffOtpSchema), verifyStaffOtp);
router.post('/users/staff', validateBody(createStaffSchema), createStaffUser);
router.patch('/users/:id', validateBody(updateUserSchema), updateUser);
router.patch('/users/:id/toggle-active', toggleUserActive);
router.patch('/super-admin/access-email', authorizeRoles('SUPER_ADMIN'), validateBody(updateAccessEmailSchema), updateSuperAdminAccessEmail);
router.get('/otr-profiles', listOTRProfiles);
router.patch('/otr-profiles/:id', updateOTRProfile);
router.patch('/otr-profiles/:id/mobile-verify', verifyOTRMobile);
router.patch('/otr-profiles/:id/verify', validateBody(verifyOTRSchema), verifyOTRProfile);
router.get('/roles', listRoles);
router.get('/audit-logs', listAuditLogs);
router.get('/email-health', (_req, res) => {
  return res.status(200).json({ success: true, email: getEmailHealthStatus() });
});

export default router;
