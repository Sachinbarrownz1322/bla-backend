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
