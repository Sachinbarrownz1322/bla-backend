import crypto from 'crypto';
import { User } from '../models/User.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { PasswordResetToken } from '../models/PasswordResetToken.js';
import { comparePassword, hashPassword } from '../utils/password.js';
import { clearAuthCookie, getTokenFromRequest, setAuthCookie, signAuthToken, verifyAuthToken } from '../utils/jwt.js';
import { logAudit } from '../utils/auditLogger.js';
import { sendEmail, escapeHtml } from '../utils/messaging.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

export async function login(req, res, next) {
  try {
    const { email, password, loginPortal } = req.body;

    const user = await User.findOne({ email })
      .select('+passwordHash +sessionVersion')
      .populate('role', 'name displayName permissions isActive');

    if (!user) {
      await logAudit({
        req,
        actorEmail: email,
        role: 'ANONYMOUS',
        action: 'USER_LOGIN_FAILED',
        targetCollection: 'users',
        details: { reason: 'USER_NOT_FOUND' },
      });
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Account is disabled. Please contact administration.',
      });
    }

    const resolvedRole = user.role?.name || user.roleName;
    if (loginPortal === 'STUDENT' && resolvedRole !== 'STUDENT') {
      return res.status(403).json({
        success: false,
        message: 'Staff and Admin accounts must sign in using BLA Login.',
      });
    }
    if (loginPortal === 'STAFF' && resolvedRole === 'STUDENT') {
      return res.status(403).json({
        success: false,
        message: 'Student accounts must sign in using Student Login.',
      });
    }

    if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
      const waitMinutes = Math.ceil((user.lockUntil.getTime() - Date.now()) / 60000);
      return res.status(423).json({
        success: false,
        message: `Account temporarily locked due to multiple failed attempts. Try again in ${waitMinutes} minute(s).`,
      });
    }

    const isMatch = await comparePassword(password, user.passwordHash);
    if (!isMatch) {
      const attempts = (user.failedLoginAttempts || 0) + 1;
      user.failedLoginAttempts = attempts;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        user.lockUntil = new Date(Date.now() + LOCK_DURATION_MS);
      }
      await user.save();

      await logAudit({
        req,
        actor: user._id,
        actorEmail: user.email,
        role: user.role?.name || user.roleName,
        action: 'USER_LOGIN_FAILED',
        targetCollection: 'users',
        targetId: user._id,
        details: { attempts },
      });

      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    user.lastLoginAt = new Date();
    await user.save();

    const roleName = user.role?.name || user.roleName;
    const token = signAuthToken({
      userId: String(user._id),
      role: roleName,
      sessionVersion: user.sessionVersion || 0,
    });

    setAuthCookie(res, token);

    await logAudit({
      req,
      actor: user._id,
      actorEmail: user.email,
      role: roleName,
      action: 'USER_LOGIN',
      targetCollection: 'users',
      targetId: user._id,
    });

    return res.status(200).json({
      success: true,
      message: 'Login successful',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        roleName,
        permissions: user.role?.permissions || [],
        otrProfile: user.otrProfile || null,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function logout(req, res, next) {
  try {
    const token = getTokenFromRequest(req);
    if (token) {
      try {
        const decoded = verifyAuthToken(token);
        await logAudit({
          req,
          actor: decoded.userId,
          role: decoded.role || 'SYSTEM',
          action: 'USER_LOGOUT',
          targetCollection: 'users',
          targetId: decoded.userId,
        });
      } catch {
        // Ignore invalid token on logout
      }
    }

    clearAuthCookie(res);
    return res.status(200).json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (err) {
    return next(err);
  }
}

export async function getMe(req, res, next) {
  try {
    let user = req.user;
    if (user.roleName === 'STUDENT' && !user.profilePhotoUrl && user.otrProfile) {
      const otrProfile = await OTRProfile.findById(user.otrProfile).select('photoUrl').lean();
      if (otrProfile?.photoUrl) {
        user = { ...user, profilePhotoUrl: otrProfile.photoUrl };
      }
    }
    return res.status(200).json({ success: true, user });
  } catch (err) {
    return next(err);
  }
}

export async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body;
    const user = await User.findById(req.user.id).select('+passwordHash +sessionVersion');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    const isMatch = await comparePassword(currentPassword, user.passwordHash);
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Current password is incorrect',
      });
    }

    user.passwordHash = await hashPassword(newPassword);
    user.passwordChangedAt = new Date();
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    await user.save();

    const token = signAuthToken({
      userId: String(user._id),
      role: req.user.roleName,
      sessionVersion: user.sessionVersion,
    });
    setAuthCookie(res, token);

    await logAudit({
      req,
      actor: user._id,
      actorEmail: user.email,
      role: req.user.roleName,
      action: 'PASSWORD_CHANGED',
      targetCollection: 'users',
      targetId: user._id,
    });

    return res.status(200).json({
      success: true,
      message: 'Password updated successfully',
      token,
    });
  } catch (err) {
    return next(err);
  }
}

export async function forgotPassword(req, res, next) {
  try {
    const { email } = req.body;
    const user = await User.findOne({ email });

    if (user && user.isActive) {
      const otp = String(crypto.randomInt(100000, 999999));
      const tokenHash = crypto.createHash('sha256').update(otp).digest('hex');

      await PasswordResetToken.create({
        user: user._id,
        tokenHash,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      });

      await sendEmail({
        to: user.email,
        toName: user.name,
        subject: 'Password Reset OTP — Barrownz Learning Academy',
        text: `Hello ${user.name || 'User'},\n\nYour password reset OTP is: ${otp}\nThis OTP is valid for 15 minutes.\n\nIf you did not request this, please ignore this email.`,
        html: `
          <div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
            <h2 style="color:#2E3192;margin:0 0 12px;">Password Reset OTP</h2>
            <p style="color:#334155;font-size:14px;">Hello ${escapeHtml(user.name || 'User')},</p>
            <p style="color:#334155;font-size:14px;">Use the following 6-digit OTP to reset your password:</p>
            <div style="background:#EEF6FC;border:1px solid #0071BC;border-radius:8px;padding:14px;text-align:center;margin:16px 0;">
              <span style="font-size:24px;font-weight:800;letter-spacing:6px;color:#2E3192;">${otp}</span>
            </div>
            <p style="color:#64748b;font-size:12px;">This OTP expires in 15 minutes. Do not share it with anyone.</p>
          </div>
        `,
      });

      await logAudit({
        req,
        actor: user._id,
        actorEmail: user.email,
        role: user.roleName,
        action: 'PASSWORD_RESET_REQUESTED',
        targetCollection: 'password_reset_tokens',
        targetId: user._id,
      });
    }

    // Generic response to prevent email enumeration
    return res.status(200).json({
      success: true,
      message: 'If an active account exists with that email, password reset instructions have been initiated.',
    });
  } catch (err) {
    return next(err);
  }
}

export async function resetPassword(req, res, next) {
  try {
    const { email, otp, newPassword } = req.body;
    const user = await User.findOne({ email }).select('+sessionVersion');
    if (!user || !user.isActive) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset OTP',
      });
    }

    const tokenHash = crypto.createHash('sha256').update(String(otp).trim()).digest('hex');

    const resetDoc = await PasswordResetToken.findOne({
      user: user._id,
      tokenHash,
      usedAt: null,
      expiresAt: { $gt: new Date() },
    });

    if (!resetDoc) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset OTP',
      });
    }

    user.passwordHash = await hashPassword(newPassword);
    user.passwordChangedAt = new Date();
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    await user.save();

    resetDoc.usedAt = new Date();
    await resetDoc.save();

    await logAudit({
      req,
      actor: user._id,
      actorEmail: user.email,
      role: user.roleName,
      action: 'PASSWORD_RESET_COMPLETED',
      targetCollection: 'users',
      targetId: user._id,
    });

    return res.status(200).json({
      success: true,
      message: 'Password has been reset successfully. You may now log in.',
    });
  } catch (err) {
    return next(err);
  }
}
