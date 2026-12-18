import { Router } from 'express';
import { Webinar } from '../models/Webinar.js';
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
import { getTrainerStudentDocuments, reviewTrainerStudentDocument, downloadStudentDocumentForStaff } from '../controllers/trainerController.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { getEmailHealthStatus } from '../utils/messaging.js';

const router = Router();

router.post('/students/enroll', authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), createStaffUser);
router.get('/documents', authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), getTrainerStudentDocuments);
router.get('/documents/:id/download', authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), downloadStudentDocumentForStaff);
router.patch('/documents/:id/status', authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), reviewTrainerStudentDocument);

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

router.get('/webinars', async (_req, res, next) => {
  try {
    const webinars = await Webinar.find().sort({ date: -1, createdAt: -1 }).lean();
    return res.status(200).json({ success: true, webinars });
  } catch (err) {
    return next(err);
  }
});

router.post('/webinars', async (req, res, next) => {
  try {
    const title = String(req.body?.title || '').trim();
    const date = req.body?.date ? new Date(req.body.date) : null;
    const startTime = String(req.body?.startTime || '').trim();
    if (!title || !date || Number.isNaN(date.getTime()) || !startTime) {
      return res.status(400).json({ success: false, message: 'Title, valid date, and start time are required.' });
    }
    const webinar = await Webinar.create({
      title,
      description: String(req.body?.description || '').trim(),
      date,
      startTime,
      endTime: String(req.body?.endTime || '').trim(),
      registrationUrl: String(req.body?.registrationUrl || '').trim(),
      status: ['upcoming', 'completed', 'cancelled'].includes(req.body?.status) ? req.body.status : 'upcoming',
      isActive: req.body?.isActive !== false,
      createdBy: req.user.id,
    });
    return res.status(201).json({ success: true, webinar });
  } catch (err) {
    return next(err);
  }
});

router.patch('/webinars/:id', async (req, res, next) => {
  try {
    const updates = {};
    if (req.body?.title !== undefined) updates.title = String(req.body.title).trim();
    if (req.body?.description !== undefined) updates.description = String(req.body.description).trim();
    if (req.body?.date !== undefined) {
      const d = new Date(req.body.date);
      if (Number.isNaN(d.getTime())) return res.status(400).json({ success: false, message: 'Invalid webinar date.' });
      updates.date = d;
    }
    if (req.body?.startTime !== undefined) updates.startTime = String(req.body.startTime).trim();
    if (req.body?.endTime !== undefined) updates.endTime = String(req.body.endTime).trim();
    if (req.body?.registrationUrl !== undefined) updates.registrationUrl = String(req.body.registrationUrl).trim();
    if (req.body?.status !== undefined && ['upcoming', 'completed', 'cancelled'].includes(req.body.status)) {
      updates.status = req.body.status;
    }
    if (req.body?.isActive !== undefined) updates.isActive = Boolean(req.body.isActive);

    const webinar = await Webinar.findByIdAndUpdate(req.params.id, { $set: updates }, { returnDocument: 'after', runValidators: true });
    if (!webinar) return res.status(404).json({ success: false, message: 'Webinar not found.' });
    return res.status(200).json({ success: true, webinar });
  } catch (err) {
    return next(err);
  }
});

router.delete('/webinars/:id', async (req, res, next) => {
  try {
    const webinar = await Webinar.findByIdAndDelete(req.params.id);
    if (!webinar) return res.status(404).json({ success: false, message: 'Webinar not found.' });
    return res.status(200).json({ success: true, message: 'Webinar deleted.' });
  } catch (err) {
    return next(err);
  }
});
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
