import { Router } from 'express';
import {
  sendEmailOtp,
  verifyEmailOtp,
  registerOTR,
  resendOTRConfirmation,
} from '../controllers/otrController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { StudentDocument } from '../models/StudentDocument.js';
import { validateBody } from '../middleware/validate.js';
import { loginRateLimiter, otpRateLimiter } from '../middleware/rateLimit.js';
import {
  sendEmailOtpSchema,
  verifyEmailOtpSchema,
  registerOTRSchema,
  resendConfirmationSchema,
} from '../validators/otrValidators.js';

const router = Router();

router.post('/send-email-otp', otpRateLimiter, validateBody(sendEmailOtpSchema), sendEmailOtp);
router.post('/verify-email-otp', otpRateLimiter, validateBody(verifyEmailOtpSchema), verifyEmailOtp);
router.post('/register', loginRateLimiter, validateBody(registerOTRSchema), registerOTR);
router.post('/resend-confirmation', otpRateLimiter, validateBody(resendConfirmationSchema), resendOTRConfirmation);

router.patch('/:id/verify-mobile', authenticate, authorizeRoles('HR', 'ADMIN', 'SUPER_ADMIN'), async (req, res, next) => {
  try {
    const existing = await OTRProfile.findById(req.params.id).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: 'OTR profile not found.' });
    }
    if (existing.mobileVerified) {
      return res.status(409).json({ success: false, message: 'Mobile number is already verified.' });
    }
    const profile = await OTRProfile.findByIdAndUpdate(
      req.params.id,
      { $set: { mobileVerified: true, mobileVerifiedAt: new Date() } },
      { returnDocument: 'after' }
    ).lean();
    return res.status(200).json({ success: true, message: 'Mobile number marked as verified.', profile });
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id/status', authenticate, authorizeRoles('HR', 'ADMIN', 'SUPER_ADMIN'), async (req, res, next) => {
  try {
    const status = String(req.body?.status || '').trim().toUpperCase();
    const remarks = String(req.body?.remarks || '').trim();
    if (!['APPROVED', 'REJECTED', 'CORRECTION_REQUIRED'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid OTR status.' });
    }
    const profile = await OTRProfile.findByIdAndUpdate(
      req.params.id,
      { $set: { status, verificationRemarks: remarks, reviewedBy: req.user.id, reviewedAt: new Date() } },
      { returnDocument: 'after' }
    ).lean();
    if (!profile) {
      return res.status(404).json({ success: false, message: 'OTR profile not found.' });
    }
    return res.status(200).json({ success: true, message: `OTR status updated to ${status}.`, profile });
  } catch (err) {
    return next(err);
  }
});

// HR / Admin read-only access to OTR profiles & student documents (no sensitive auth fields)
router.get('/profiles', authenticate, authorizeRoles('HR', 'ADMIN', 'SUPER_ADMIN'), async (_req, res, next) => {
  try {
    const [profiles, documents] = await Promise.all([
      OTRProfile.find()
        .populate('user', 'name email phone isActive')
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
      StudentDocument.find()
        .select('student otrProfile documentType title fileUrl status verifiedBy createdAt')
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
    ]);
    return res.status(200).json({ success: true, profiles, documents });
  } catch (err) {
    return next(err);
  }
});

export default router;
