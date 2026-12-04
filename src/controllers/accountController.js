import { z } from 'zod';
import { User } from '../models/User.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { logAudit } from '../utils/auditLogger.js';
import { saveToStorage } from '../utils/storageAdapter.js';

const staffRoles = new Set(['SUPER_ADMIN', 'ADMIN', 'HR', 'TRAINER']);
const phonePattern = /^(?:\+91|91|0)?[6-9]\d{9}$/;

const addressSchema = z.object({
  street: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100).optional(),
  district: z.string().trim().min(2).max(100).optional(),
  state: z.string().trim().min(2).max(100).optional(),
  pincode: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Valid 6-digit PIN code required').optional(),
}).strict();

export const updateAccountProfileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().regex(phonePattern, 'Valid 10-digit Indian phone required').optional(),
  alternatePhone: z.string().trim().refine(
    (value) => !value || phonePattern.test(value),
    'Valid 10-digit Indian alternate phone required'
  ).optional(),
  address: addressSchema.optional(),
  education: z.object({
    percentageOrCgpa: z.string().trim().max(30).optional(),
  }).strict().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: 'At least one editable profile field is required',
});

function toAccountProfile(user, otrProfile) {
  const roleName = user.role?.name || user.roleName;
  const isStudent = roleName === 'STUDENT';
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    phone: user.phone,
    roleName,
    roleDisplayName: user.role?.displayName || roleName,
    permissions: user.role?.permissions || [],
    accountStatus: user.isActive ? 'Active' : 'Disabled',
    emailVerified: Boolean(user.isEmailVerified),
    phoneVerified: Boolean(user.isPhoneVerified),
    employeeId: user.employeeId || '',
    department: user.department || '',
    createdAt: user.createdAt,
    profilePhotoUrl: user.profilePhotoUrl || (isStudent ? otrProfile?.photoUrl || '' : ''),
    ...(roleName === 'SUPER_ADMIN'
      ? {
          accessEmail: user.accessEmail || '',
          accessEmailVerified: Boolean(user.accessEmailVerified),
        }
      : {}),
    editableFields: isStudent
      ? ['alternatePhone', 'address', 'education.percentageOrCgpa']
      : ['name', 'phone'],
    personal: isStudent
      ? {
          alternatePhone: otrProfile?.alternatePhone || '',
          address: otrProfile?.address || {},
          percentageOrCgpa: otrProfile?.education?.percentageOrCgpa || '',
        }
      : {},
    otr: isStudent && otrProfile
      ? {
          number: otrProfile.otrNumber,
          fullName: otrProfile.fullName,
          email: otrProfile.email,
          phone: otrProfile.phone,
          emailVerified: Boolean(otrProfile.emailVerified),
          mobileVerified: Boolean(otrProfile.mobileVerified),
          status: otrProfile.status,
          trainingTrack: otrProfile.trainingTrack,
        }
      : null,
  };
}

async function getAccountUser(userId) {
  const user = await User.findById(userId)
    .populate('role', 'name displayName permissions isActive')
    .lean();
  if (!user) return null;

  let otrProfile = null;
  if ((user.role?.name || user.roleName) === 'STUDENT' && user.otrProfile) {
    otrProfile = await OTRProfile.findById(user.otrProfile)
      .select('otrNumber fullName email phone emailVerified mobileVerified status trainingTrack photoUrl alternatePhone address education.percentageOrCgpa')
      .lean();
  }
  return { user, otrProfile };
}

export async function getAccountProfile(req, res, next) {
  try {
    const account = await getAccountUser(req.user.id);
    if (!account) {
      return res.status(404).json({ success: false, message: 'User account not found' });
    }
    return res.status(200).json({
      success: true,
      profile: toAccountProfile(account.user, account.otrProfile),
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateAccountProfile(req, res, next) {
  try {
    const roleName = req.user.roleName;
    const isStudent = roleName === 'STUDENT';
    const hasStudentFields = ['alternatePhone', 'address', 'education']
      .some((field) => Object.hasOwn(req.body, field));
    const hasStaffFields = ['name', 'phone'].some((field) => Object.hasOwn(req.body, field));

    if ((isStudent && hasStaffFields) || (!isStudent && hasStudentFields)) {
      return res.status(400).json({
        success: false,
        message: 'One or more submitted fields are not editable for this account',
      });
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User account not found' });
    }

    if (staffRoles.has(roleName)) {
      if (req.body.name !== undefined) user.name = req.body.name;
      if (req.body.phone !== undefined && req.body.phone !== user.phone) {
        user.phone = req.body.phone;
        user.isPhoneVerified = false;
      }
      await user.save();
    } else if (isStudent) {
      if (!user.otrProfile) {
        return res.status(404).json({ success: false, message: 'No OTR profile linked to this account' });
      }
      const profile = await OTRProfile.findById(user.otrProfile);
      if (!profile) {
        return res.status(404).json({ success: false, message: 'OTR profile not found' });
      }

      if (req.body.alternatePhone !== undefined) profile.alternatePhone = req.body.alternatePhone;
      if (req.body.address) {
        profile.address = { ...profile.address.toObject(), ...req.body.address };
      }
      if (req.body.education?.percentageOrCgpa !== undefined) {
        profile.education.percentageOrCgpa = req.body.education.percentageOrCgpa;
      }
      await profile.save();
    } else {
      return res.status(403).json({ success: false, message: 'Profile updates are not permitted for this role' });
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: roleName,
      action: 'ACCOUNT_PROFILE_UPDATED',
      targetCollection: isStudent ? 'otr_profiles' : 'users',
      targetId: isStudent ? user.otrProfile : user._id,
      details: { fields: Object.keys(req.body) },
    });

    const account = await getAccountUser(req.user.id);
    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      profile: toAccountProfile(account.user, account.otrProfile),
    });
  } catch (err) {
    if (err?.code === 11000 && err?.keyPattern?.phone) {
      return res.status(409).json({ success: false, message: 'This phone number is already in use' });
    }
    return next(err);
  }
}

function detectImageType(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', safeExt: '.jpg' };
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { mimeType: 'image/png', safeExt: '.png' };
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mimeType: 'image/webp', safeExt: '.webp' };
  }
  return null;
}

export async function updateProfilePhoto(req, res, next) {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, message: 'Select a profile image to upload' });
    }

    const detected = detectImageType(req.file.buffer);
    if (!detected || detected.mimeType !== req.file.mimetype) {
      return res.status(400).json({
        success: false,
        message: 'Image content is invalid or does not match the selected file type',
      });
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User account not found' });
    }

    const stored = await saveToStorage({
      buffer: req.file.buffer,
      safeExt: detected.safeExt,
      folder: 'profile-photos',
    });
    user.profilePhotoUrl = stored.url;
    await user.save();

    await logAudit({
      req,
      actor: user._id,
      actorEmail: user.email,
      role: req.user.roleName,
      action: 'ACCOUNT_PROFILE_PHOTO_UPDATED',
      targetCollection: 'users',
      targetId: user._id,
    });

    return res.status(200).json({
      success: true,
      message: 'Profile photo updated successfully',
      profilePhotoUrl: user.profilePhotoUrl,
    });
  } catch (err) {
    return next(err);
  }
}
