import { Router } from 'express';
import {
  sendEmailOtp,
  verifyEmailOtp,
  registerOTR,
  resendOTRConfirmation,
} from '../controllers/otrController.js';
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

export default router;
