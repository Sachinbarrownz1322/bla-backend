import { Router } from 'express';
import crypto from 'crypto';
import Razorpay from 'razorpay';
import { TrainingRegistration } from '../models/TrainingRegistration.js';
import { OTRProfile } from '../models/OTRProfile.js';
import User from '../models/User.js';
import Role from '../models/Role.js';
import { hashPassword } from '../utils/password.js';
import { generateOTRNumber } from '../utils/otrGenerator.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { sendRegistrationConfirmationEmail, sendEmail } from '../utils/messaging.js';

const router = Router();

function getRazorpayClient() {
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keyId || !keySecret) {
    const err = new Error('Razorpay is not configured on the server.');
    err.statusCode = 503;
    throw err;
  }
  return { client: new Razorpay({ key_id: keyId, key_secret: keySecret }), keyId, keySecret };
}

router.post('/create-order', async (req, res, next) => {
  try {
    const { amountPaid, mobile } = req.body;
    const cleanPhone = String(mobile || '').trim();
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid 10-digit Indian mobile number (starting with 6-9).',
      });
    }
    const amount = Number(amountPaid);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ success: false, message: 'Valid amount is required.' });
    }

    const { client, keyId } = getRazorpayClient();
    const order = await client.orders.create({
      amount: Math.round(amount * 100),
      currency: 'INR',
      receipt: `bla_reg_${Date.now()}`,
    });

    return res.status(200).json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId,
    });
  } catch (err) {
    // If Razorpay payment was verified but registration failed, initiate automatic refund & notify student
    const paymentId = req.body?.razorpayPaymentId;
    const studentEmail = String(req.body?.email || '').trim().toLowerCase();
    const studentName = String(req.body?.fullName || 'Student').trim();
    if (paymentId) {
      let refundId = null;
      try {
        const { client } = getRazorpayClient();
        const refund = await client.payments.refund(paymentId, {
          notes: { reason: 'Training registration failed after payment' },
        });
        refundId = refund?.id || 'INITIATED';
      } catch (refundErr) {
        console.error('[AUTO_REFUND_FAILED]', paymentId, refundErr?.message);
      }

      if (studentEmail) {
        sendEmail({
          to: studentEmail,
          toName: studentName,
          subject: 'BLA Registration Not Completed — Payment Refund Initiated',
          html: `<p>Dear ${studentName},</p><p>Your training registration could <strong>not be completed (Status: NOT REGISTERED)</strong> due to a temporary server error.</p><p><strong>Payment ID:</strong> ${paymentId}<br/><strong>Refund Status:</strong> ${refundId ? `Initiated (Ref: ${refundId})` : 'Will be refunded automatically / by support'}</p><p>Your paid amount will be credited back to your original payment method. Please try registering again after a few minutes, or contact Barrownz Learning Academy support (+91 9076760009) if you need help.</p>`,
        }).catch(() => {});
      }

      return res.status(err?.statusCode || 500).json({
        success: false,
        message: `Registration could not be completed (NOT REGISTERED). ${
          refundId ? `Automatic refund initiated (Ref: ${refundId}).` : 'Please contact support with your Payment ID for refund.'
        } Please try again after a few minutes.`,
      });
    }
    return next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const {
      trainingMode,
      mobile,
      fullName,
      trainingType,
      technology,
      education,
      currentYear,
      fatherName,
      email,
      alternateMobile,
      collegeName,
      paymentType,
      amountPaid,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body;

    if (!trainingMode || !mobile || !fullName || !trainingType || !technology || !education || !currentYear || !fatherName || !collegeName) {
      return res.status(400).json({
        success: false,
        message: 'All required registration fields must be filled.',
      });
    }

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: 'Razorpay payment verification details are required.',
      });
    }

    const { keySecret } = getRazorpayClient();
    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    if (expectedSignature !== razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: 'Invalid Razorpay payment signature.',
      });
    }

    const cleanPhone = String(mobile).trim();
    const cleanEmail = String(email || `${cleanPhone}@student.barrownz.in`).trim().toLowerCase();

    const registration = await TrainingRegistration.create({
      trainingMode,
      mobile: cleanPhone,
      fullName,
      trainingType,
      technology,
      education,
      currentYear,
      fatherName,
      email: cleanEmail,
      alternateMobile: alternateMobile || '',
      collegeName,
      paymentType: paymentType === 'FULL' ? 'FULL' : 'REGISTRATION',
      amountPaid: Number(amountPaid || 500),
      paymentStatus: 'PAID',
      paymentMode: 'RAZORPAY',
      transactionRef: razorpay_payment_id,
    });

    // Link or create permanent OTRProfile + Student User account
    let otr = await OTRProfile.findOne({ $or: [{ phone: cleanPhone }, { email: cleanEmail }] });
    let user = await User.findOne({ $or: [{ phone: cleanPhone }, { email: cleanEmail }] });
    const isNewStudent = !user;

    if (!user) {
      const studentRole = await Role.findOne({ name: 'STUDENT' });
      const passwordHash = await hashPassword(cleanPhone);
      user = await User.create({
        name: fullName,
        email: cleanEmail,
        phone: cleanPhone,
        passwordHash,
        role: studentRole?._id,
        roleName: 'STUDENT',
        isActive: true,
        registrationFeePaid: true,
        registrationFeePaidAt: new Date(),
        registrationFeeAmount: 500,
      });
    } else if (!user.registrationFeePaid) {
      user.registrationFeePaid = true;
      user.registrationFeePaidAt = new Date();
      user.registrationFeeAmount = 500;
      await user.save();
    }

    if (!otr) {
      const otrNumber = await generateOTRNumber();
      otr = await OTRProfile.create({
        user: user._id,
        otrNumber,
        fullName,
        fatherName,
        email: cleanEmail,
        phone: cleanPhone,
        dob: new Date('2002-01-01'),
        gender: 'Male',
        category: 'GEN',
        address: { city: 'Lucknow', district: 'Lucknow', state: 'Uttar Pradesh', pincode: '226001' },
        education: {
          highestQualification: education,
          collegeUniversity: collegeName,
          passingYear: new Date().getFullYear(),
        },
        trainingTrack: trainingType,
        status: 'SUBMITTED',
      });
    }

    if (!user.otrProfile) {
      user.otrProfile = otr._id;
      await user.save();
    }

    const websiteOrigin = (process.env.WEBSITE_URL || (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',')[0]).trim();
    sendRegistrationConfirmationEmail({
      to: cleanEmail,
      toName: fullName,
      otrNumber: otr.otrNumber,
      courseName: `${technology} (${trainingType})`,
      paymentStatus: isNewStudent
        ? `PAID | Login ID: ${cleanEmail} | Default Password: ${cleanPhone}`
        : 'PAID',
      loginUrl: `${websiteOrigin}/login?mode=student`,
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      message: 'Training registration and Razorpay payment completed.',
      otrNumber: otr.otrNumber,
      loginEmail: user.email,
      registration,
    });
  } catch (err) {
    // If Razorpay payment was verified but registration failed, initiate automatic refund & notify student
    const paymentId = req.body?.razorpayPaymentId;
    const studentEmail = String(req.body?.email || '').trim().toLowerCase();
    const studentName = String(req.body?.fullName || 'Student').trim();
    if (paymentId) {
      let refundId = null;
      try {
        const { client } = getRazorpayClient();
        const refund = await client.payments.refund(paymentId, {
          notes: { reason: 'Training registration failed after payment' },
        });
        refundId = refund?.id || 'INITIATED';
      } catch (refundErr) {
        console.error('[AUTO_REFUND_FAILED]', paymentId, refundErr?.message);
      }

      if (studentEmail) {
        sendEmail({
          to: studentEmail,
          toName: studentName,
          subject: 'BLA Registration Not Completed — Payment Refund Initiated',
          html: `<p>Dear ${studentName},</p><p>Your training registration could <strong>not be completed (Status: NOT REGISTERED)</strong> due to a temporary server error.</p><p><strong>Payment ID:</strong> ${paymentId}<br/><strong>Refund Status:</strong> ${refundId ? `Initiated (Ref: ${refundId})` : 'Will be refunded automatically / by support'}</p><p>Your paid amount will be credited back to your original payment method. Please try registering again after a few minutes, or contact Barrownz Learning Academy support (+91 9076760009) if you need help.</p>`,
        }).catch(() => {});
      }

      return res.status(err?.statusCode || 500).json({
        success: false,
        message: `Registration could not be completed (NOT REGISTERED). ${
          refundId ? `Automatic refund initiated (Ref: ${refundId}).` : 'Please contact support with your Payment ID for refund.'
        } Please try again after a few minutes.`,
      });
    }
    return next(err);
  }
});

router.get('/', authenticate, authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR'), async (_req, res, next) => {
  try {
    const registrations = await TrainingRegistration.find().sort({ createdAt: -1 }).lean();
    return res.status(200).json({
      success: true,
      count: registrations.length,
      registrations,
    });
  } catch (err) {
    // If Razorpay payment was verified but registration failed, initiate automatic refund & notify student
    const paymentId = req.body?.razorpayPaymentId;
    const studentEmail = String(req.body?.email || '').trim().toLowerCase();
    const studentName = String(req.body?.fullName || 'Student').trim();
    if (paymentId) {
      let refundId = null;
      try {
        const { client } = getRazorpayClient();
        const refund = await client.payments.refund(paymentId, {
          notes: { reason: 'Training registration failed after payment' },
        });
        refundId = refund?.id || 'INITIATED';
      } catch (refundErr) {
        console.error('[AUTO_REFUND_FAILED]', paymentId, refundErr?.message);
      }

      if (studentEmail) {
        sendEmail({
          to: studentEmail,
          toName: studentName,
          subject: 'BLA Registration Not Completed — Payment Refund Initiated',
          html: `<p>Dear ${studentName},</p><p>Your training registration could <strong>not be completed (Status: NOT REGISTERED)</strong> due to a temporary server error.</p><p><strong>Payment ID:</strong> ${paymentId}<br/><strong>Refund Status:</strong> ${refundId ? `Initiated (Ref: ${refundId})` : 'Will be refunded automatically / by support'}</p><p>Your paid amount will be credited back to your original payment method. Please try registering again after a few minutes, or contact Barrownz Learning Academy support (+91 9076760009) if you need help.</p>`,
        }).catch(() => {});
      }

      return res.status(err?.statusCode || 500).json({
        success: false,
        message: `Registration could not be completed (NOT REGISTERED). ${
          refundId ? `Automatic refund initiated (Ref: ${refundId}).` : 'Please contact support with your Payment ID for refund.'
        } Please try again after a few minutes.`,
      });
    }
    return next(err);
  }
});

export default router;
