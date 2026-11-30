import { Router } from 'express';
import crypto from 'crypto';
import { TrainingRegistration } from '../models/TrainingRegistration.js';
import { OTRProfile } from '../models/OTRProfile.js';
import User from '../models/User.js';
import Role from '../models/Role.js';
import { hashPassword } from '../utils/password.js';
import { generateOTRNumber } from '../utils/otrGenerator.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';

const router = Router();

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
    } = req.body;

    if (!trainingMode || !mobile || !fullName || !trainingType || !technology || !education || !currentYear || !fatherName || !collegeName) {
      return res.status(400).json({
        success: false,
        message: 'All required registration fields must be filled.',
      });
    }

    const transactionRef = `TESTPAY-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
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
      paymentMode: 'TEST_PAY',
      transactionRef,
    });

    // Link or create permanent OTRProfile + Student User account
    let otr = await OTRProfile.findOne({ $or: [{ phone: cleanPhone }, { email: cleanEmail }] });
    let user = await User.findOne({ $or: [{ phone: cleanPhone }, { email: cleanEmail }] });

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

    return res.status(201).json({
      success: true,
      message: 'Training registration and test payment completed.',
      otrNumber: otr.otrNumber,
      loginEmail: user.email,
      registration,
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/', authenticate, authorizeRoles('ADMIN', 'SUPER_ADMIN'), async (_req, res, next) => {
  try {
    const registrations = await TrainingRegistration.find().sort({ createdAt: -1 }).lean();
    return res.status(200).json({
      success: true,
      count: registrations.length,
      registrations,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
