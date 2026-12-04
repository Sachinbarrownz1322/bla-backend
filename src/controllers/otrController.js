import crypto from 'crypto';
import { User } from '../models/User.js';
import { Role } from '../models/Role.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { Notification } from '../models/Notification.js';
import { VerificationOTP } from '../models/VerificationOTP.js';
import { generateOTRNumber } from '../utils/otrGenerator.js';
import { hashPassword } from '../utils/password.js';
import { setAuthCookie, signAuthToken } from '../utils/jwt.js';
import { logAudit } from '../utils/auditLogger.js';
import { sendEmail, sendSMS, sendOTRConfirmationEmail } from '../utils/messaging.js';
import { normalizeIndianPhone } from '../validators/otrValidators.js';

function getOtpConfig() {
  return {
    expiryMinutes: Math.max(1, Number(process.env.OTP_EXPIRY_MINUTES || 10)),
    cooldownSeconds: Math.max(10, Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 60)),
    maxAttempts: Math.max(1, Number(process.env.OTP_MAX_ATTEMPTS || 5)),
  };
}

function hashOtp(channel, target, otp) {
  const secret = process.env.JWT_SECRET || 'bla-otp-hmac-fallback';
  return crypto.createHmac('sha256', secret).update(`${channel}:${target}:${otp}`).digest('hex');
}

function safeCompareHex(a, b) {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function issueOtp(channel, target) {
  const { expiryMinutes, cooldownSeconds } = getOtpConfig();
  const existing = await VerificationOTP.findOne({ channel, target });

  if (existing && existing.lastSentAt) {
    const elapsedSec = (Date.now() - new Date(existing.lastSentAt).getTime()) / 1000;
    if (elapsedSec < cooldownSeconds) {
      const waitSec = Math.ceil(cooldownSeconds - elapsedSec);
      const err = new Error(`Please wait ${waitSec} second(s) before requesting another OTP.`);
      err.statusCode = 429;
      throw err;
    }
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const otpHash = hashOtp(channel, target, otp);
  const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);

  await VerificationOTP.findOneAndUpdate(
    { channel, target },
    {
      $set: {
        otpHash,
        expiresAt,
        lastSentAt: new Date(),
        attempts: 0,
        verified: false,
        verifiedAt: null,
        consumed: false,
        consumedAt: null,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

  return { otp, expiryMinutes };
}

async function checkAndVerifyOtp(channel, target, otp) {
  const { maxAttempts } = getOtpConfig();
  const record = await VerificationOTP.findOne({ channel, target });

  if (!record) {
    return { ok: false, status: 400, message: `No active ${channel.toLowerCase()} OTP found. Please request a new OTP.` };
  }

  if (record.consumed) {
    return { ok: false, status: 400, message: 'This OTP has already been used. Please request a new OTP.' };
  }

  if (new Date() > new Date(record.expiresAt)) {
    return { ok: false, status: 400, message: 'OTP has expired. Please request a new OTP.' };
  }

  if (record.attempts >= maxAttempts) {
    return { ok: false, status: 429, message: 'Maximum OTP verification attempts exceeded. Please request a new OTP.' };
  }

  const incomingHash = hashOtp(channel, target, otp);
  if (!safeCompareHex(record.otpHash, incomingHash)) {
    record.attempts += 1;
    await record.save();
    return { ok: false, status: 400, message: 'Incorrect OTP. Please try again.' };
  }

  record.verified = true;
  record.verifiedAt = new Date();
  await record.save();

  return { ok: true, verifiedAt: record.verifiedAt };
}

export async function sendEmailOtp(req, res, next) {
  try {
    const email = req.body.email;

    const [existingUser, existingOTR] = await Promise.all([
      User.findOne({ email }).lean(),
      OTRProfile.findOne({ email }).lean(),
    ]);
    if (existingUser || existingOTR) {
      return res.status(409).json({
        success: false,
        message: 'An account or OTR profile with this email already exists.',
      });
    }

    const { otp, expiryMinutes } = await issueOtp('EMAIL', email);

    try {
      await sendEmail({
        to: email,
        subject: 'BLA OTR Email Verification OTP',
        text: `Your Barrownz Learning Academy (BLA) email verification OTP is ${otp}. It is valid for ${expiryMinutes} minutes. Do not share this code with anyone.`,
        html: `<p>Your Barrownz Learning Academy (BLA) email verification OTP is <strong style="font-size:18px;letter-spacing:2px;">${otp}</strong>.</p><p>This code is valid for ${expiryMinutes} minutes.</p>`,
      });
    } catch (sendErr) {
      await VerificationOTP.deleteOne({ channel: 'EMAIL', target: email, verified: false });
      throw sendErr;
    }

    return res.status(200).json({
      success: true,
      message: `Verification OTP sent to ${email}`,
      expiresInMinutes: expiryMinutes,
    });
  } catch (err) {
    return next(err);
  }
}

export async function verifyEmailOtp(req, res, next) {
  try {
    const { email, otp } = req.body;
    const result = await checkAndVerifyOtp('EMAIL', email, otp);
    if (!result.ok) {
      return res.status(result.status).json({ success: false, message: result.message });
    }
    return res.status(200).json({
      success: true,
      verified: true,
      message: 'Email verified successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

export async function sendMobileOtp(req, res, next) {
  try {
    const phone = normalizeIndianPhone(req.body.phone);

    const [existingUser, existingOTR] = await Promise.all([
      User.findOne({ phone }).lean(),
      OTRProfile.findOne({ phone }).lean(),
    ]);
    if (existingUser || existingOTR) {
      return res.status(409).json({
        success: false,
        message: 'An account or OTR profile with this mobile number already exists.',
      });
    }

    const { otp, expiryMinutes } = await issueOtp('MOBILE', phone);

    try {
      await sendSMS({
        to: phone,
        message: `Your BLA OTR mobile verification OTP is ${otp}. Valid for ${expiryMinutes} minutes. Do not share it.`,
      });
    } catch (sendErr) {
      await VerificationOTP.deleteOne({ channel: 'MOBILE', target: phone, verified: false });
      throw sendErr;
    }

    return res.status(200).json({
      success: true,
      message: `Verification OTP sent to mobile ending in ${phone.slice(-4)}`,
      expiresInMinutes: expiryMinutes,
    });
  } catch (err) {
    return next(err);
  }
}

export async function verifyMobileOtp(req, res, next) {
  try {
    const phone = normalizeIndianPhone(req.body.phone);
    const { otp } = req.body;
    const result = await checkAndVerifyOtp('MOBILE', phone, otp);
    if (!result.ok) {
      return res.status(result.status).json({ success: false, message: result.message });
    }
    return res.status(200).json({
      success: true,
      verified: true,
      message: 'Mobile number verified successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

export async function registerOTR(req, res, next) {
  try {
    const data = req.body;
    const normalizedPhone = normalizeIndianPhone(data.phone);

    // 1. Prevent duplicate registrations before checking/consuming OTPs or generating OTR sequence
    const [existingUser, existingOTR] = await Promise.all([
      User.findOne({ $or: [{ email: data.email }, { phone: normalizedPhone }] }).lean(),
      OTRProfile.findOne({ $or: [{ email: data.email }, { phone: normalizedPhone }] }).lean(),
    ]);

    if (existingUser || existingOTR) {
      const emailTaken =
        existingUser?.email === data.email || existingOTR?.email === data.email;
      return res.status(409).json({
        success: false,
        message: emailTaken
          ? 'This email is already registered. Please use a different email.'
          : 'This mobile number is already registered. Please use a different mobile number.',
      });
    }

    // 2. Require Email OTP verification (unconsumed); Mobile verification is optional/PENDING when SMS is not configured
    const [emailOtpRecord, mobileOtpRecord] = await Promise.all([
      VerificationOTP.findOne({ channel: 'EMAIL', target: data.email, verified: true, consumed: false }),
      VerificationOTP.findOne({ channel: 'MOBILE', target: normalizedPhone, verified: true, consumed: false }),
    ]);

    if (!emailOtpRecord) {
      return res.status(400).json({
        success: false,
        message: 'Email verification is required before completing OTR registration.',
      });
    }

    const isMobileVerified = Boolean(mobileOtpRecord);

    // 3. Fetch authoritative STUDENT role from DB
    const studentRole = await Role.findOne({ name: 'STUDENT', isActive: true });
    if (!studentRole) {
      return res.status(500).json({
        success: false,
        message: 'Student role is not configured in the system.',
      });
    }

    // 4. Atomically consume Email OTP (and Mobile OTP if verified) so they cannot be reused
    const now = new Date();
    const consumedEmail = await VerificationOTP.findOneAndUpdate(
      { _id: emailOtpRecord._id, verified: true, consumed: false },
      { $set: { consumed: true, consumedAt: now } },
      { returnDocument: 'after' }
    );

    if (!consumedEmail) {
      return res.status(409).json({
        success: false,
        message: 'Email verification session already consumed. Please verify again.',
      });
    }

    if (mobileOtpRecord) {
      await VerificationOTP.findOneAndUpdate(
        { _id: mobileOtpRecord._id, verified: true, consumed: false },
        { $set: { consumed: true, consumedAt: now } }
      );
    }

    // 5. Generate atomic OTR number (BLA-YYYY-XXXXX) ONLY after verification succeeds
    const otrNumber = await generateOTRNumber();

    // 6. Create OTRProfile and User account
    const otrProfile = await OTRProfile.create({
      otrNumber,
      fullName: data.fullName,
      fatherName: data.fatherName,
      motherName: data.motherName,
      dob: new Date(data.dob),
      gender: data.gender,
      category: data.category,
      email: data.email,
      phone: normalizedPhone,
      alternatePhone: data.alternatePhone ? normalizeIndianPhone(data.alternatePhone) : '',
      emailVerified: true,
      emailVerifiedAt: emailOtpRecord.verifiedAt || now,
      mobileVerified: false,
      mobileVerifiedAt: null,
      address: data.address,
      education: data.education,
      trainingTrack: data.trainingTrack,
      preferredBatchMode: data.preferredBatchMode,
      status: 'VERIFIED',
      verifiedAt: now,
    });

    const passwordHash = await hashPassword(data.password);
    let user;
    try {
      user = await User.create({
        name: data.fullName,
        email: data.email,
        phone: normalizedPhone,
        passwordHash,
        role: studentRole._id,
        roleName: 'STUDENT',
        otrProfile: otrProfile._id,
        isActive: true,
      });
    } catch (userErr) {
      await OTRProfile.deleteOne({ _id: otrProfile._id });
      throw userErr;
    }

    otrProfile.user = user._id;
    await otrProfile.save();

    const token = signAuthToken({
      userId: String(user._id),
      role: 'STUDENT',
    });
    setAuthCookie(res, token);

    await logAudit({
      req,
      actor: user._id,
      actorEmail: user.email,
      role: 'STUDENT',
      action: 'OTR_REGISTERED',
      targetCollection: 'otr_profiles',
      targetId: otrProfile._id,
      details: {
        otrNumber: otrProfile.otrNumber,
        trainingTrack: otrProfile.trainingTrack,
        emailVerified: true,
        mobileVerified: isMobileVerified,
      },
    });

    // Notify Admin & Super Admin in-app about new auto-verified OTR
    await Notification.create({
      targetRole: 'ADMIN',
      type: 'SUCCESS',
      title: `New OTR Registered & Auto-Verified: ${otrProfile.fullName}`,
      message: `OTR ${otrProfile.otrNumber} | ${otrProfile.phone} | ${otrProfile.email} | Track: ${otrProfile.trainingTrack}`,
      createdBy: user._id,
    }).catch(() => {});

    // 7. Send OTR Confirmation Email via Gmail SMTP (never fail registration or duplicate OTR if email delivery fails)
    let confirmationEmailSent = false;
    let confirmationEmailError = '';
    try {
      await sendOTRConfirmationEmail({
        to: otrProfile.email,
        studentName: otrProfile.fullName,
        otrNumber: otrProfile.otrNumber,
        mobile: otrProfile.phone,
        registrationDate: otrProfile.createdAt || now,
        mobileVerificationStatus: isMobileVerified ? 'Verified' : 'Pending',
      });
      confirmationEmailSent = true;
    } catch (emailErr) {
      confirmationEmailSent = false;
      confirmationEmailError = emailErr.message || 'Confirmation email could not be delivered.';
    }

    return res.status(201).json({
      success: true,
      message: 'OTR Registration completed successfully.',
      otrNumber: otrProfile.otrNumber,
      confirmationEmailSent,
      ...(confirmationEmailError ? { confirmationEmailError } : {}),
      profile: {
        id: otrProfile._id,
        otrNumber: otrProfile.otrNumber,
        fullName: otrProfile.fullName,
        email: otrProfile.email,
        phone: otrProfile.phone,
        emailVerified: otrProfile.emailVerified,
        mobileVerified: otrProfile.mobileVerified,
        mobileVerificationStatus: isMobileVerified ? 'Verified' : 'Pending',
        trainingTrack: otrProfile.trainingTrack,
        preferredBatchMode: otrProfile.preferredBatchMode,
        status: otrProfile.status,
      },
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        roleName: user.roleName,
        otrProfile: otrProfile._id,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function resendOTRConfirmation(req, res, next) {
  try {
    const { email, otrNumber } = req.body;
    const otrProfile = await OTRProfile.findOne({ email, otrNumber }).lean();
    if (!otrProfile) {
      return res.status(404).json({
        success: false,
        message: 'No matching OTR registration found for this email and OTR number.',
      });
    }

    await sendOTRConfirmationEmail({
      to: otrProfile.email,
      studentName: otrProfile.fullName,
      otrNumber: otrProfile.otrNumber,
      mobile: otrProfile.phone,
      registrationDate: otrProfile.createdAt,
      mobileVerificationStatus: otrProfile.mobileVerified ? 'Verified' : 'Pending',
    });

    return res.status(200).json({
      success: true,
      message: `OTR confirmation email sent to ${otrProfile.email}.`,
    });
  } catch (err) {
    return next(err);
  }
}

export async function verifyStudentPublic(req, res, next) {
  try {
    const otrNumber = String(req.params.otrNumber || '').trim().toUpperCase();
    if (!otrNumber) {
      return res.status(400).json({
        success: false,
        message: 'OTR number is required',
      });
    }

    const profile = await OTRProfile.findOne({ otrNumber })
      .select('otrNumber fullName trainingTrack preferredBatchMode status emailVerified mobileVerified createdAt')
      .lean();

    if (!profile) {
      return res.status(404).json({
        success: false,
        message: 'No student record found for this OTR number',
      });
    }

    return res.status(200).json({
      success: true,
      student: profile,
    });
  } catch (err) {
    return next(err);
  }
}
