import crypto from 'crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { User } from '../models/User.js';
import { Role } from '../models/Role.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { VerificationOTP } from '../models/VerificationOTP.js';
import { Course } from '../models/Course.js';
import { Batch } from '../models/Batch.js';
import { Assessment } from '../models/Assessment.js';
import { Certificate } from '../models/Certificate.js';
import { AuditLog } from '../models/AuditLog.js';
import { Attendance } from '../models/Attendance.js';
import { TestSubmission } from '../models/TestSubmission.js';
import { Inquiry } from '../models/Inquiry.js';
import { CmsTestimonial } from '../models/CmsModels.js';
import { hashPassword } from '../utils/password.js';
import { logAudit } from '../utils/auditLogger.js';
import { sendEmail, sendStaffAccountEmail } from '../utils/messaging.js';

export const createStaffSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().toLowerCase(),
  phone: z.string().trim().regex(/^(?:\+91|91|0)?[6-9]\d{9}$/, 'Valid 10-digit Indian phone required'),
  password: z.string().min(8).max(128),
  roleName: z.enum(['ADMIN', 'HR', 'TRAINER']),
  employeeId: z.string().trim().max(60).optional().default(''),
  department: z.string().trim().max(120).optional().default(''),
});

export const sendStaffOtpSchema = z.object({
  email: z.string().trim().email('Valid email address required').toLowerCase(),
  roleName: z.enum(['ADMIN', 'HR', 'TRAINER']).optional().default('TRAINER'),
});

export const verifyStaffOtpSchema = z.object({
  email: z.string().trim().email('Valid email address required').toLowerCase(),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
});

const MAX_ADMIN_ACCOUNTS = 2;

function hashStaffOtp(email, otp) {
  const secret = process.env.JWT_SECRET || 'bla-otp-hmac-fallback';
  return crypto.createHmac('sha256', secret).update(`EMAIL:${email}:${otp}`).digest('hex');
}

function safeCompareHex(a, b) {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^(?:\+91|91|0)?[6-9]\d{9}$/, 'Valid 10-digit Indian phone required')
    .optional(),
  roleName: z.enum(['STUDENT', 'TRAINER', 'HR', 'ADMIN']).optional(),
  employeeId: z.string().trim().max(60).optional(),
  department: z.string().trim().max(120).optional(),
  isActive: z.boolean().optional(),
});

export const updateAccessEmailSchema = z.object({
  accessEmail: z.string().trim().email('Valid email address required').toLowerCase(),
});

export const verifyOTRSchema = z.object({
  status: z.enum(['VERIFIED', 'REJECTED']),
  rejectionReason: z.string().trim().optional().default(''),
});

export async function getAdminDashboardStats(req, res, next) {
  try {
    const [
      totalStudents,
      totalTrainers,
      totalOTR,
      pendingOTR,
      activeCourses,
      activeBatches,
      totalAssessments,
      issuedCertificates,
      newInquiries,
      totalInquiries,
      pendingReviews,
      recentAudits,
    ] = await Promise.all([
      User.countDocuments({ roleName: 'STUDENT', isActive: true }),
      User.countDocuments({ roleName: 'TRAINER', isActive: true }),
      OTRProfile.countDocuments(),
      OTRProfile.countDocuments({ status: 'SUBMITTED' }),
      Course.countDocuments({ isActive: true }),
      Batch.countDocuments({ status: { $in: ['UPCOMING', 'ONGOING'] } }),
      Assessment.countDocuments(),
      Certificate.countDocuments({ isRevoked: false }),
      Inquiry.countDocuments({ status: 'NEW' }),
      Inquiry.countDocuments(),
      CmsTestimonial.countDocuments({ isDeleted: false, moderationStatus: 'PENDING' }),
      AuditLog.find(
        req.user.roleName === 'SUPER_ADMIN'
          ? {}
          : { role: { $ne: 'SUPER_ADMIN' }, actorEmail: { $ne: 'superadmin@barrownz.in' } }
      )
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
    ]);

    return res.status(200).json({
      success: true,
      stats: {
        totalStudents,
        totalTrainers,
        totalOTR,
        pendingOTR,
        activeCourses,
        activeBatches,
        totalAssessments,
        issuedCertificates,
        newInquiries,
        totalInquiries,
        pendingReviews,
      },
      recentAudits,
    });
  } catch (err) {
    return next(err);
  }
}

export async function listUsers(req, res, next) {
  try {
    const filter = {};
    if (req.user.roleName !== 'SUPER_ADMIN') {
      filter.roleName = { $in: ['ADMIN', 'HR', 'TRAINER', 'STUDENT'] };
    }
    if (req.query.roleName) {
      const requested = String(req.query.roleName).toUpperCase();
      if (requested === 'SUPER_ADMIN' && req.user.roleName !== 'SUPER_ADMIN') {
        return res.status(200).json({ success: true, count: 0, users: [] });
      }
      filter.roleName = requested;
    }
    const [users, adminCount] = await Promise.all([
      User.find(filter)
        .select('-passwordHash -sessionVersion')
        .populate('otrProfile', 'otrNumber status')
        .sort({ createdAt: -1 })
        .lean(),
      ['SUPER_ADMIN', 'ADMIN'].includes(req.user.roleName)
        ? User.countDocuments({ roleName: 'ADMIN' })
        : Promise.resolve(undefined),
    ]);

    return res.status(200).json({
      success: true,
      count: users.length,
      ...(adminCount !== undefined ? { adminCount, maxAdmins: MAX_ADMIN_ACCOUNTS } : {}),
      users,
    });
  } catch (err) {
    return next(err);
  }
}

export async function sendStaffOtp(req, res, next) {
  try {
    const { email, roleName } = req.body;

    if (roleName === 'ADMIN') {
      if (!['SUPER_ADMIN', 'ADMIN'].includes(req.user.roleName)) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: Only Super Admin or Admin can create Admin accounts.',
        });
      }
      const adminCount = await User.countDocuments({ roleName: 'ADMIN' });
      if (adminCount >= MAX_ADMIN_ACCOUNTS) {
        return res.status(409).json({
          success: false,
          message: `Maximum limit of ${MAX_ADMIN_ACCOUNTS} Admin accounts has been reached.`,
        });
      }
    }

    const existing = await User.findOne({ email }).lean();
    if (existing) {
      return res.status(409).json({ success: false, message: 'Email is already registered.' });
    }

    const cooldownSeconds = Math.max(10, Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 60));
    const expiryMinutes = Math.max(1, Number(process.env.OTP_EXPIRY_MINUTES || 10));
    const existingOtp = await VerificationOTP.findOne({ channel: 'EMAIL', target: email });

    if (existingOtp && existingOtp.lastSentAt) {
      const elapsed = (Date.now() - new Date(existingOtp.lastSentAt).getTime()) / 1000;
      if (elapsed < cooldownSeconds) {
        return res.status(429).json({
          success: false,
          message: `Please wait ${Math.ceil(cooldownSeconds - elapsed)} second(s) before requesting another OTP.`,
        });
      }
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashStaffOtp(email, otp);

    await VerificationOTP.findOneAndUpdate(
      { channel: 'EMAIL', target: email },
      {
        $set: {
          otpHash,
          expiresAt: new Date(Date.now() + expiryMinutes * 60 * 1000),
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

    try {
      await sendEmail({
        to: email,
        subject: `BLA ${roleName} Account Verification OTP`,
        text: `Your Barrownz Learning Academy (BLA) ${roleName} verification OTP is ${otp}. Valid for ${expiryMinutes} minutes.`,
        html: `
          <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;">
            <div style="background:#ffffff;padding:28px;border-radius:10px;border:1px solid #e2e8f0;">
              <h2 style="margin:0 0 8px;color:#2E3192;font-size:20px;">Barrownz Learning Academy</h2>
              <p style="margin:0 0 16px;color:#64748b;font-size:13px;">${roleName} Account Verification</p>
              <p style="margin:0 0 16px;color:#1e293b;font-size:14px;">Use the following 6-digit OTP to verify your <strong>${roleName}</strong> account:</p>
              <div style="text-align:center;padding:16px;margin:16px 0;background:#eef6fc;border:1px solid #bfdbfe;border-radius:8px;">
                <span style="font-size:28px;font-weight:700;letter-spacing:8px;color:#1e3a8a;">${otp}</span>
              </div>
              <p style="margin:0;color:#64748b;font-size:12px;">This OTP expires in ${expiryMinutes} minutes. Do not share it with anyone.</p>
            </div>
          </div>
        `,
      });
    } catch (sendErr) {
      await VerificationOTP.deleteOne({ channel: 'EMAIL', target: email, verified: false });
      throw sendErr;
    }

    return res.status(200).json({
      success: true,
      message: `Verification OTP sent to ${email}`,
    });
  } catch (err) {
    return next(err);
  }
}

export async function verifyStaffOtp(req, res, next) {
  try {
    const { email, otp } = req.body;
    const maxAttempts = Math.max(1, Number(process.env.OTP_MAX_ATTEMPTS || 5));
    const record = await VerificationOTP.findOne({ channel: 'EMAIL', target: email });

    if (!record || record.consumed) {
      return res.status(400).json({ success: false, message: 'No active OTP found. Please send a new OTP.' });
    }
    if (new Date() > new Date(record.expiresAt)) {
      return res.status(400).json({ success: false, message: 'OTP has expired. Please request a new OTP.' });
    }
    if (record.attempts >= maxAttempts) {
      return res.status(429).json({ success: false, message: 'Maximum OTP attempts exceeded. Request a new OTP.' });
    }

    const incomingHash = hashStaffOtp(email, otp);
    if (!safeCompareHex(record.otpHash, incomingHash)) {
      record.attempts += 1;
      await record.save();
      return res.status(400).json({ success: false, message: 'Incorrect OTP. Please try again.' });
    }

    record.verified = true;
    record.verifiedAt = new Date();
    await record.save();

    return res.status(200).json({
      success: true,
      verified: true,
      message: 'Staff email verified successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

export async function createStaffUser(req, res, next) {
  try {
    const {
      name,
      email,
      phone,
      password,
      roleName,
      employeeId,
      department,
      paymentMode,
      feeType,
      paymentAmount,
      transactionId,
      paymentScreenshot,
      fatherName,
      college,
      passingYear,
      qualification,
      program,
      trainingMode,
    } = req.body;

    if (roleName === 'STUDENT') {
      const amt = Number(paymentAmount || 0);
      if (!paymentMode || !Number.isFinite(amt) || amt <= 0) {
        return res.status(400).json({
          success: false,
          message: 'Payment mode and a valid payment amount (> 0) are required for adding a student.',
        });
      }
      if (!String(transactionId || '').trim() && !String(paymentScreenshot || '').trim()) {
        return res.status(400).json({
          success: false,
          message: 'Please provide either a Transaction ID or upload a Payment Screenshot.',
        });
      }
    }

    if (req.user.roleName === 'HR' && roleName !== 'STUDENT') {
      return res.status(403).json({
        success: false,
        message: 'Access denied: HR team can only enroll STUDENT accounts.',
      });
    }

    // Only SUPER_ADMIN can create ADMIN accounts; both SUPER_ADMIN and ADMIN can create TRAINER
    if (roleName === 'ADMIN') {
      if (!['SUPER_ADMIN', 'ADMIN'].includes(req.user.roleName)) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: Only Super Admin or Admin can create Admin accounts.',
        });
      }
      const adminCount = await User.countDocuments({ roleName: 'ADMIN' });
      if (adminCount >= MAX_ADMIN_ACCOUNTS) {
        return res.status(409).json({
          success: false,
          message: `Maximum limit of ${MAX_ADMIN_ACCOUNTS} Admin accounts has been reached.`,
        });
      }
    }

    const existing = await User.findOne({ $or: [{ email }, { phone }] }).lean();
    if (existing) {
      return res.status(409).json({ success: false, message: 'Email or phone already registered' });
    }

    let otpRecord = null;
    if (roleName !== 'STUDENT') {
      otpRecord = await VerificationOTP.findOne({
        channel: 'EMAIL',
        target: email,
        verified: true,
        consumed: false,
      });
      if (!otpRecord) {
        return res.status(400).json({
          success: false,
          message: 'Email OTP verification is required before creating this account.',
        });
      }
    }

    let roleDoc = await Role.findOne({ name: roleName, isActive: true });
    if (!roleDoc && roleName === 'HR') {
      roleDoc = await Role.findOneAndUpdate(
        { name: 'HR' },
        {
          $setOnInsert: {
            name: 'HR',
            displayName: 'Human Resources',
            description: 'HR staff for certificate management',
            permissions: ['certificates:issue', 'certificates:read', 'certificates:revoke'],
            isActive: true,
          },
        },
        { upsert: true, new: true }
      );
    }
    if (!roleDoc) {
      return res.status(400).json({ success: false, message: `Role ${roleName} not found` });
    }

    if (otpRecord) {
      const consumed = await VerificationOTP.findOneAndUpdate(
        { _id: otpRecord._id, verified: true, consumed: false },
        { $set: { consumed: true, consumedAt: new Date() } },
        { returnDocument: 'after' }
      );
      if (!consumed) {
        return res.status(409).json({ success: false, message: 'Email verification already used. Please verify again.' });
      }
    }

    const finalPassword = roleName === 'STUDENT' && !String(password || '').trim() ? String(phone || '').trim() : password;
    const otrNumber = roleName === 'STUDENT' ? `BLA2026${String(Math.floor(10000 + Math.random() * 90000))}` : '';
    const receiptNo = roleName === 'STUDENT' ? `BLA${String(Math.floor(100000 + Math.random() * 900000))}` : '';
    const resolvedFeeType = String(feeType || 'REGISTRATION').toUpperCase();
    const resolvedPaymentStatus = resolvedFeeType === 'FULL_COURSE' ? 'FULL_PAID' : 'PAID';

    const user = await User.create({
      name,
      email,
      phone,
      passwordHash: await hashPassword(finalPassword),
      role: roleDoc._id,
      roleName,
      employeeId: employeeId || '',
      department: department || '',
      isActive: true,
      isEmailVerified: true,
      ...(roleName === 'STUDENT'
        ? {
            manualPayment: {
              paymentMode: String(paymentMode || 'UPI').toUpperCase(),
              feeType: resolvedFeeType,
              paymentStatus: resolvedPaymentStatus,
              amount: Number(paymentAmount || 0),
              transactionId: String(transactionId || '').trim(),
              screenshotUrl: String(paymentScreenshot || '').trim(),
              receiptNo,
              recordedBy: req.user.id,
              recordedAt: new Date(),
            },
            studentDetails: {
              otrNumber,
              fatherName: String(fatherName || '').trim(),
              college: String(college || '').trim(),
              passingYear: String(passingYear || '').trim(),
              qualification: String(qualification || '').trim(),
              program: String(program || '').trim(),
              trainingMode: String(trainingMode || 'CLASSROOM').trim(),
            },
          }
        : {}),
    });

    if (roleName !== 'ADMIN') {
      await logAudit({
        req,
        actor: req.user.id,
        actorEmail: req.user.email,
        role: req.user.roleName,
        action: 'STAFF_USER_CREATED',
        targetCollection: 'users',
        targetId: user._id,
        details: { email: user.email, roleName },
      });
    }

    let emailSent = false;
    try {
      await sendStaffAccountEmail({ to: user.email, name: user.name, roleName: user.roleName });
      emailSent = true;
    } catch {
      emailSent = false;
    }

    return res.status(201).json({
      success: true,
      message: `${roleName} account created successfully${emailSent ? ' and confirmation email sent' : ''}`,
      emailSent,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        roleName: user.roleName,
        employeeId: user.employeeId,
        department: user.department,
        isActive: user.isActive,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateUser(req, res, next) {
  try {
    const target = await User.findById(req.params.id);
    if (!target) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (target.roleName === 'SUPER_ADMIN') {
      return res.status(req.user.roleName === 'SUPER_ADMIN' ? 403 : 404).json({
        success: false,
        message: req.user.roleName === 'SUPER_ADMIN' ? 'Super Admin role/account cannot be modified here.' : 'User not found',
      });
    }

    const { name, phone, roleName, employeeId, department, isActive } = req.body;
    if (name !== undefined) target.name = name;
    if (phone !== undefined) target.phone = phone;
    if (employeeId !== undefined) target.employeeId = employeeId;
    if (department !== undefined) target.department = department;
    if (isActive !== undefined && String(target._id) !== String(req.user.id)) {
      target.isActive = isActive;
    }

    if (roleName && roleName !== target.roleName) {
      if (roleName === 'ADMIN') {
        if (!['SUPER_ADMIN', 'ADMIN'].includes(req.user.roleName)) {
          return res.status(403).json({
            success: false,
            message: 'Access denied: Only Super Admin or Admin can assign the Admin role.',
          });
        }
        const adminCount = await User.countDocuments({ roleName: 'ADMIN' });
        if (adminCount >= MAX_ADMIN_ACCOUNTS) {
          return res.status(409).json({
            success: false,
            message: `Maximum limit of ${MAX_ADMIN_ACCOUNTS} Admin accounts has been reached.`,
          });
        }
      }
      const roleDoc = await Role.findOne({ name: roleName, isActive: true });
      if (!roleDoc) {
        return res.status(400).json({ success: false, message: `Role ${roleName} not found` });
      }
      target.role = roleDoc._id;
      target.roleName = roleDoc.name;
    }

    await target.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'USER_UPDATED',
      targetCollection: 'users',
      targetId: target._id,
      details: { targetEmail: target.email, roleName: target.roleName },
    });

    return res.status(200).json({
      success: true,
      message: 'User updated successfully',
      user: {
        _id: target._id,
        name: target.name,
        email: target.email,
        phone: target.phone,
        roleName: target.roleName,
        isActive: target.isActive,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function toggleUserActive(req, res, next) {
  try {
    if (String(req.params.id) === String(req.user.id)) {
      return res.status(400).json({ success: false, message: 'Cannot disable your own active account' });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (user.roleName === 'SUPER_ADMIN' && req.user.roleName !== 'SUPER_ADMIN') {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (user.roleName === 'SUPER_ADMIN') {
      return res.status(403).json({
        success: false,
        message: 'Super Admin account cannot be disabled.',
      });
    }

    user.isActive = !user.isActive;
    await user.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: user.isActive ? 'USER_ACTIVATED' : 'USER_DISABLED',
      targetCollection: 'users',
      targetId: user._id,
    });

    return res.status(200).json({
      success: true,
      message: `User ${user.isActive ? 'activated' : 'disabled'}`,
      isActive: user.isActive,
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateSuperAdminAccessEmail(req, res, next) {
  try {
    if (req.user.roleName !== 'SUPER_ADMIN') {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    user.accessEmail = req.body.accessEmail;
    user.accessEmailVerified = false;
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Super Admin access email saved (Pending OTP Verification).',
      accessEmail: user.accessEmail,
      accessEmailVerified: user.accessEmailVerified,
    });
  } catch (err) {
    return next(err);
  }
}

export async function listOTRProfiles(req, res, next) {
  try {
    const filter = {};
    if (req.query.status) filter.status = String(req.query.status).toUpperCase();

    const profiles = await OTRProfile.find(filter)
      .populate('user', 'registrationFeePaid registrationFeePaidAt')
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({ success: true, count: profiles.length, profiles });
  } catch (err) {
    return next(err);
  }
}

export async function updateOTRProfile(req, res, next) {
  try {
    const profile = await OTRProfile.findById(req.params.id);
    if (!profile) return res.status(404).json({ success: false, message: 'OTR Profile not found' });

    const { fullName, phone, email, trainingTrack, collegeName } = req.body;
    if (fullName !== undefined) profile.fullName = String(fullName).trim();
    if (phone !== undefined) profile.phone = String(phone).trim();
    if (email !== undefined) profile.email = String(email).trim().toLowerCase();
    if (trainingTrack !== undefined) profile.trainingTrack = String(trainingTrack).trim();
    if (collegeName !== undefined) profile.collegeName = String(collegeName).trim();
    await profile.save();

    if (profile.user) {
      await User.findByIdAndUpdate(profile.user, {
        ...(fullName !== undefined ? { name: profile.fullName } : {}),
        ...(phone !== undefined ? { phone: profile.phone } : {}),
        ...(email !== undefined ? { email: profile.email } : {}),
      }).catch(() => {});
    }

    return res.status(200).json({ success: true, message: 'OTR profile updated successfully', profile });
  } catch (err) {
    return next(err);
  }
}

export async function verifyOTRMobile(req, res, next) {
  try {
    const { mobileVerified, remarks } = req.body;
    if (typeof mobileVerified !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'mobileVerified must be a strict boolean (true or false).',
      });
    }

    const profile = await OTRProfile.findById(req.params.id);
    if (!profile) return res.status(404).json({ success: false, message: 'OTR Profile not found' });

    const prevStatus = profile.mobileVerified ? 'VERIFIED' : 'PENDING';
    const newStatus = mobileVerified ? 'VERIFIED' : 'PENDING';

    // Idempotency guard: do not write duplicate audit logs if status is unchanged
    if (Boolean(profile.mobileVerified) === mobileVerified) {
      return res.status(200).json({
        success: true,
        message: `Mobile status is already ${newStatus}`,
        profile,
      });
    }

    const session = await mongoose.startSession();
    let updatedProfile = null;
    try {
      await session.withTransaction(async () => {
        updatedProfile = await OTRProfile.findByIdAndUpdate(
          req.params.id,
          {
            $set: {
              mobileVerified,
              mobileVerifiedAt: mobileVerified ? new Date() : null,
            },
          },
          { returnDocument: 'after', session }
        );

        if (profile.user) {
          await User.findByIdAndUpdate(
            profile.user,
            { $set: { isPhoneVerified: mobileVerified } },
            { session }
          );
        }

        await AuditLog.create(
          [
            {
              actor: req.user.id,
              actorEmail: req.user.email,
              role: req.user.roleName,
              action: 'OTR_MOBILE_VERIFICATION_UPDATED',
              targetCollection: 'otr_profiles',
              targetId: String(profile._id),
              ipAddress: req.ip || '',
              userAgent: req.get('user-agent') || '',
              details: {
                otrNumber: profile.otrNumber,
                phone: profile.phone,
                previousStatus: prevStatus,
                newStatus,
                remarks: String(remarks || '').trim(),
              },
            },
          ],
          { session }
        );
      });
    } finally {
      await session.endSession();
    }

    return res.status(200).json({
      success: true,
      message: `Mobile status updated to ${newStatus}`,
      profile: updatedProfile,
    });
  } catch (err) {
    return next(err);
  }
}

export async function verifyOTRProfile(req, res, next) {
  try {
    const { status, rejectionReason } = req.body;
    const profile = await OTRProfile.findById(req.params.id);
    if (!profile) {
      return res.status(404).json({ success: false, message: 'OTR profile not found' });
    }

    profile.status = status;
    profile.verifiedBy = req.user.id;
    profile.verifiedAt = new Date();
    profile.rejectionReason = status === 'REJECTED' ? rejectionReason : '';
    await profile.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: `OTR_${status}`,
      targetCollection: 'otr_profiles',
      targetId: profile._id,
      details: { otrNumber: profile.otrNumber, status },
    });

    return res.status(200).json({
      success: true,
      message: `OTR ${profile.otrNumber} marked as ${status}`,
      profile,
    });
  } catch (err) {
    return next(err);
  }
}

export async function listRoles(req, res, next) {
  try {
    const roles = await Role.find().sort({ name: 1 }).lean();
    return res.status(200).json({ success: true, roles });
  } catch (err) {
    return next(err);
  }
}

export async function listAuditLogs(req, res, next) {
  try {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const filter = { role: { $ne: 'SUPER_ADMIN' }, actorEmail: { $ne: 'superadmin@barrownz.in' } };
    const logs = await AuditLog.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    return res.status(200).json({ success: true, count: logs.length, logs });
  } catch (err) {
    return next(err);
  }
}

export async function getPlatformAnalytics(req, res, next) {
  try {
    const [otrAgg, batches, attendanceDocs, submissions, certAgg] = await Promise.all([
      OTRProfile.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Batch.find({ status: { $in: ['UPCOMING', 'ONGOING'] } })
        .select('name code maxCapacity students status')
        .populate('course', 'title')
        .limit(10)
        .lean(),
      Attendance.find().select('records.status').lean(),
      TestSubmission.find({ status: { $in: ['SUBMITTED', 'AUTO_SUBMITTED'] } })
        .select('percentage isPassed')
        .lean(),
      Certificate.aggregate([{ $group: { _id: '$isRevoked', count: { $sum: 1 } } }]),
    ]);

    const otrBreakdown = { SUBMITTED: 0, VERIFIED: 0, REJECTED: 0 };
    for (const row of otrAgg) {
      if (row._id in otrBreakdown) otrBreakdown[row._id] = row.count;
    }

    let totalAttendanceMarks = 0;
    let presentOrLateMarks = 0;
    for (const doc of attendanceDocs) {
      for (const r of doc.records || []) {
        totalAttendanceMarks += 1;
        if (r.status === 'PRESENT' || r.status === 'LATE') presentOrLateMarks += 1;
      }
    }
    const attendanceRate =
      totalAttendanceMarks > 0 ? Number(((presentOrLateMarks / totalAttendanceMarks) * 100).toFixed(1)) : 0;

    const totalSubmissions = submissions.length;
    const passedCount = submissions.filter((s) => s.isPassed).length;
    const avgScore =
      totalSubmissions > 0
        ? Number((submissions.reduce((acc, s) => acc + (s.percentage || 0), 0) / totalSubmissions).toFixed(1))
        : 0;

    let validCerts = 0;
    let revokedCerts = 0;
    for (const row of certAgg) {
      if (row._id === true) revokedCerts = row.count;
      else validCerts = row.count;
    }

    const batchUtilization = batches.map((b) => ({
      _id: b._id,
      name: b.name,
      code: b.code,
      courseTitle: b.course?.title || '',
      enrolled: b.students?.length || 0,
      maxCapacity: b.maxCapacity || 30,
      utilizationPct: Math.min(
        100,
        Math.round(((b.students?.length || 0) / (b.maxCapacity || 30)) * 100)
      ),
    }));

    return res.status(200).json({
      success: true,
      analytics: {
        otrBreakdown,
        attendance: {
          totalSessions: attendanceDocs.length,
          totalRecords: totalAttendanceMarks,
          presentOrLateMarks,
          attendanceRate,
        },
        assessments: {
          totalSubmissions,
          passedCount,
          failedCount: totalSubmissions - passedCount,
          passRate: totalSubmissions > 0 ? Number(((passedCount / totalSubmissions) * 100).toFixed(1)) : 0,
          avgScore,
        },
        certificates: {
          validCerts,
          revokedCerts,
        },
        batchUtilization,
      },
    });
  } catch (err) {
    return next(err);
  }
}
