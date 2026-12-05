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
import { sendEmail } from '../utils/messaging.js';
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
        .populate('user', 'name email phone isActive registrationFeePaid registrationFeePaidAt')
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

router.post('/:id/payment-reminder', authenticate, authorizeRoles('HR', 'ADMIN', 'SUPER_ADMIN'), async (req, res, next) => {
  try {
    const profile = await OTRProfile.findById(req.params.id).populate('user', 'name email registrationFeePaid').lean();
    if (!profile) {
      return res.status(404).json({ success: false, message: 'OTR profile not found.' });
    }
    if (profile.user?.registrationFeePaid) {
      return res.status(409).json({ success: false, message: 'OTR registration fee is already paid.' });
    }
    const toEmail = profile.user?.email || profile.email;
    if (!toEmail) {
      return res.status(400).json({ success: false, message: 'Student email not found.' });
    }
    const studentName = profile.fullName || profile.user?.name || 'Student';
    await sendEmail({
      to: toEmail,
      subject: 'Reminder: Complete Your BLA OTR Registration Fee (₹500)',
      text: `Dear ${studentName},\n\nYour One-Time Registration (OTR ID: ${profile.otrNumber}) is complete, and your 1-week free trial class access is active. Please complete your ₹500 OTR Registration Fee in your Student Panel.\n\nRegards,\nBarrownz Learning Academy`,
      html: `<div style="background:#f3f4f6;padding:24px;font-family:Arial,sans-serif;">
        <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;">
          <div style="background:#333333;color:#ffffff;padding:20px;text-align:center;font-size:20px;font-weight:bold;">BLA Payment Reminder</div>
          <div style="padding:24px;color:#1f2937;font-size:14px;line-height:1.6;">
            <p>Dear ${studentName},</p>
            <p>Your One-Time Registration (OTR) is complete and your 1-week free trial class access is active. Please complete your ₹500 OTR Registration Fee from your Student Panel to keep your portal access active.</p>
            <p>If you have any queries, feel free to reach out to our support team at +91 9076760009, +91 9076760003.</p>
            <div style="border:1px solid #e5e7eb;padding:16px;margin-top:16px;">
              <p style="margin:0 0 8px;font-weight:bold;">OTR Information</p>
              <p style="margin:4px 0;"><strong>OTR ID:</strong> ${profile.otrNumber}</p>
              <p style="margin:4px 0;"><strong>Registration Fee:</strong> ₹500/-</p>
              <p style="margin:4px 0;"><strong>Status:</strong> Pending</p>
            </div>
          </div>
          <div style="background:#f3f4f6;padding:16px;text-align:center;font-size:12px;color:#4b5563;">
            <p style="margin:4px 0;font-weight:bold;">Barrownz Learning Academy</p>
            <p style="margin:4px 0;">Email: support@barrownz.com</p>
            <p style="margin:4px 0;">Website: www.barrownzlearning.com</p>
            <p style="margin:8px 0 0;font-weight:bold;">Thank You!</p>
          </div>
        </div>
      </div>`,
    });
    return res.status(200).json({ success: true, message: `Payment reminder email sent to ${toEmail}.` });
  } catch (err) {
    return next(err);
  }
});

export default router;
