import { Router } from 'express';
import { LegacyRecord } from '../models/LegacyRecord.js';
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

router.post('/students/enroll', authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), createStaffUser);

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

router.get('/legacy-records/tables', authorizeRoles('SUPER_ADMIN', 'ADMIN'), async (_req, res, next) => {
  try {
    const tables = await LegacyRecord.aggregate([
      { $group: { _id: '$sourceTable', count: { $sum: 1 }, sourceFile: { $first: '$sourceFile' } } },
      { $sort: { _id: 1 } },
    ]);
    return res.status(200).json({ success: true, tables });
  } catch (err) {
    return next(err);
  }
});

router.get('/legacy-records', authorizeRoles('SUPER_ADMIN', 'ADMIN'), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 25)));
    const sourceTable = String(req.query.table || '').trim();
    const search = String(req.query.search || '').trim();

    const filter = {};
    if (sourceTable) filter.sourceTable = sourceTable;
    if (search) filter.searchText = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };

    const [items, total] = await Promise.all([
      LegacyRecord.find(filter)
        .sort({ sourceTable: 1, rowNumber: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      LegacyRecord.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
