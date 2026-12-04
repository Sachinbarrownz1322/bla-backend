import crypto from 'crypto';
import { Certificate } from '../models/Certificate.js';
import { VerificationOTP } from '../models/VerificationOTP.js';
import { TestSubmission } from '../models/TestSubmission.js';
import { Assessment } from '../models/Assessment.js';
import { Batch } from '../models/Batch.js';
import { Course } from '../models/Course.js';
import { User } from '../models/User.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { Notification } from '../models/Notification.js';
import { generateCertificateId } from '../utils/certificateGenerator.js';
import { logAudit } from '../utils/auditLogger.js';
import { sendEmail, getEmailHealthStatus } from '../utils/messaging.js';

export async function listResults(req, res, next) {
  try {
    const { assessmentId } = req.query;
    const filter = {
      status: { $in: ['SUBMITTED', 'AUTO_SUBMITTED', 'DISQUALIFIED'] },
    };

    if (assessmentId) {
      filter.assessment = assessmentId;
    }

    if (req.user.roleName === 'STUDENT') {
      filter.student = req.user.id;
      const enabledAssessmentIds = await Assessment.find({ isEnabled: { $ne: false } }).select('_id').lean();
      filter.assessment = { $in: enabledAssessmentIds.map((assessment) => assessment._id) };
    } else if (req.user.roleName === 'TRAINER') {
      const trainerBatches = await Batch.find({
        $or: [{ trainer: req.user.id }, { coTrainers: req.user.id }],
      })
        .select('_id course')
        .lean();
      const batchIds = trainerBatches.map((b) => b._id);
      const courseIds = trainerBatches.map((b) => b.course);

      const allowedAssessments = await Assessment.find({
        isEnabled: { $ne: false },
        $or: [
          { createdBy: req.user.id },
          { batch: { $in: batchIds } },
          { course: { $in: courseIds }, batch: null },
        ],
      })
        .select('_id')
        .lean();

      const allowedIds = allowedAssessments.map((a) => a._id);
      if (assessmentId) {
        if (!allowedIds.some((id) => String(id) === String(assessmentId))) {
          return res.status(403).json({ success: false, message: 'Access denied to this assessment' });
        }
      } else {
        filter.assessment = { $in: allowedIds };
      }
    }

    const results = await TestSubmission.find(filter)
      .populate('student', 'name email')
      .populate('otrProfile', 'otrNumber fullName')
      .populate({
        path: 'assessment',
        select: 'title code totalMarks passingPercentage course batch',
        populate: [
          { path: 'course', select: 'title code' },
          { path: 'batch', select: 'name code' },
        ],
      })
      .sort({ submittedAt: -1, createdAt: -1 })
      .lean();

    return res.status(200).json({ success: true, results });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A certificate with this Certificate ID already exists.',
      });
    }
    return next(err);
  }
}

export async function findCertificatesByEmail(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return [];

  const matchedUsers = await User.find({ email: cleanEmail }).select('_id').lean();
  const userIds = matchedUsers.map((u) => u._id);

  const orClauses = [{ studentEmail: cleanEmail }];
  if (userIds.length > 0) {
    orClauses.push({ user: { $in: userIds } });
  }

  return Certificate.find({ $or: orClauses, isDeleted: { $ne: true } })
    .populate('course', 'title code')
    .select('certificateId certificateType courseTitle course issueDate isRevoked studentName')
    .sort({ issueDate: -1, createdAt: -1 })
    .lean();
}

export async function getCertificateHistoryByEmail(req, res, next) {
  try {
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email query parameter is required' });
    }
    const certificates = await findCertificatesByEmail(email);
    return res.status(200).json({
      success: true,
      email,
      count: certificates.length,
      nextNumber: certificates.length + 1,
      certificates,
    });
  } catch (err) {
    return next(err);
  }
}

export async function searchStudentsForCertificate(req, res, next) {
  try {
    const q = String(req.query.q || '').trim();
    const filter = { roleName: 'STUDENT', isActive: true };
    if (q) {
      const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: regex }, { email: regex }, { phone: regex }];
    }

    const students = await User.find(filter)
      .select('name email phone otrProfile')
      .populate('otrProfile', 'otrNumber fullName')
      .sort({ name: 1 })
      .limit(50)
      .lean();

    return res.status(200).json({ success: true, students });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A certificate with this Certificate ID already exists.',
      });
    }
    return next(err);
  }
}

export async function listCertificates(req, res, next) {
  try {
    const filter = {};
    if (req.user.roleName === 'STUDENT') {
      filter.user = req.user.id;
      filter.isDeleted = { $ne: true };
    } else if (!(req.query.includeDeleted === 'true' && ['ADMIN', 'SUPER_ADMIN'].includes(req.user.roleName))) {
      filter.isDeleted = { $ne: true };
    }

    const certificates = await Certificate.find(filter)
      .populate('user', 'name email')
      .populate('otrProfile', 'otrNumber fullName')
      .populate('course', 'title code')
      .populate('batch', 'name code')
      .populate('assessment', 'title code')
      .populate('issuedBy', 'name roleName')
      .sort({ issueDate: -1, createdAt: -1 })
      .lean();

    return res.status(200).json({ success: true, certificates });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A certificate with this Certificate ID already exists.',
      });
    }
    return next(err);
  }
}

function hashCertOtp(email, otp) {
  const secret = process.env.JWT_SECRET || 'bla-otp-hmac-fallback';
  return crypto.createHmac('sha256', secret).update(`CERT_OTP:${email}:${otp}`).digest('hex');
}

export async function sendCertificateOtp(req, res, next) {
  try {
    const { email, studentName } = req.body;
    const existingOtp = await VerificationOTP.findOne({ channel: 'EMAIL', target: email }).lean();
    if (existingOtp?.lastSentAt && Date.now() - new Date(existingOtp.lastSentAt).getTime() < 30 * 1000) {
      return res.status(429).json({
        success: false,
        message: 'Please wait 30 seconds before requesting another OTP.',
      });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashCertOtp(email, otp);

    await VerificationOTP.findOneAndUpdate(
      { channel: 'EMAIL', target: email },
      {
        $set: {
          otpHash,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
          lastSentAt: new Date(),
          attempts: 0,
          verified: false,
          consumed: false,
          consumedAt: null,
        },
      },
      { upsert: true, new: true }
    );

    try {
      await sendEmail({
        to: email,
        subject: 'BLA Certificate Generation OTP',
        html: `<p>Dear ${studentName || 'Student'},</p><p>Your 6-digit OTP to authorize your BLA certificate generation is: <strong style="font-size:18px">${otp}</strong></p><p>This OTP is valid for 10 minutes.</p>`,
      });
    } catch (smtpErr) {
      return res.status(502).json({
        success: false,
        message: smtpErr?.message || 'Failed to send OTP email via Gmail SMTP.',
      });
    }

    return res.status(200).json({ success: true, message: `OTP sent to ${email}` });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A certificate with this Certificate ID already exists.',
      });
    }
    return next(err);
  }
}

export async function verifyCertificateOtp(req, res, next) {
  try {
    const { email, otp } = req.body;
    const record = await VerificationOTP.findOne({
      channel: 'EMAIL',
      target: email,
      consumed: false,
      expiresAt: { $gt: new Date() },
    });

    if (!record) {
      return res.status(400).json({ success: false, message: 'Invalid or expired OTP' });
    }
    if (record.attempts >= 5) {
      return res.status(429).json({ success: false, message: 'Too many invalid OTP attempts. Please request a new OTP.' });
    }
    if (record.otpHash !== hashCertOtp(email, otp)) {
      record.attempts += 1;
      await record.save();
      return res.status(400).json({ success: false, message: 'Invalid or expired OTP' });
    }

    record.verified = true;
    record.verifiedAt = new Date();
    await record.save();
    return res.status(200).json({ success: true, verified: true, message: 'Student OTP verified successfully' });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A certificate with this Certificate ID already exists.',
      });
    }
    return next(err);
  }
}

export async function issueCertificate(req, res, next) {
  try {
    const {
      certificateId: manualCertificateId,
      studentId,
      studentName: manualStudentName,
      studentEmail: manualStudentEmail,
      studentCustomId,
      courseId,
      courseTitle: manualCourseTitle,
      otp,
      batchId,
      assessmentId,
      submissionId,
      certificateType,
      gradeOrScore,
      issueDate,
      trainingStartDate,
      trainingEndDate,
      duration,
      category,
      themeConfig,
      templateConfig,
      allowAdditional,
    } = req.body;

    const [studentById, otrById, course] = await Promise.all([
      studentId ? User.findById(studentId).lean() : Promise.resolve(null),
      studentId ? OTRProfile.findOne({ user: studentId }).lean() : Promise.resolve(null),
      courseId ? Course.findById(courseId).lean() : Promise.resolve(null),
    ]);

    let student = studentById;
    let otr = otrById;
    if (!student && manualStudentEmail) {
      student = await User.findOne({ email: manualStudentEmail.toLowerCase(), roleName: 'STUDENT' }).lean();
      if (student) {
        otr = await OTRProfile.findOne({ user: student._id }).lean();
      }
    }

    const resolvedName = otr?.fullName || student?.name || manualStudentName;
    const resolvedEmail = student?.email || manualStudentEmail || '';
    const resolvedCourseTitle = course?.title || manualCourseTitle;

    if (!resolvedName) {
      return res.status(400).json({ success: false, message: 'Student name or valid studentId is required' });
    }
    if (!resolvedCourseTitle) {
      return res.status(400).json({ success: false, message: 'Course title or valid courseId is required' });
    }

    if (otp) {
      if (!resolvedEmail) {
        return res.status(400).json({ success: false, message: 'Student email is required for OTP verification' });
      }
      const otpRecord = await VerificationOTP.findOne({
        channel: 'EMAIL',
        target: resolvedEmail.toLowerCase(),
        consumed: false,
        expiresAt: { $gt: new Date() },
      });
      if (!otpRecord || otpRecord.otpHash !== hashCertOtp(resolvedEmail.toLowerCase(), otp)) {
        return res.status(400).json({ success: false, message: 'Invalid or expired student OTP' });
      }
      otpRecord.verified = true;
      otpRecord.consumed = true;
      otpRecord.consumedAt = new Date();
      await otpRecord.save();
    }

    if (student && course && !allowAdditional) {
      const duplicateQuery = {
        user: student._id,
        course: course._id,
        certificateType,
        isRevoked: false,
      };
      if (assessmentId) duplicateQuery.assessment = assessmentId;

      const existing = await Certificate.findOne(duplicateQuery).lean();
      if (existing) {
        return res.status(409).json({
          success: false,
          message: `Active certificate (${existing.certificateId}) already issued for this student/course`,
        });
      }
    }

    const previousCerts = resolvedEmail ? await findCertificatesByEmail(resolvedEmail) : [];
    const certificateNumber = previousCerts.length + 1;

    let certificateId;
    if (manualCertificateId && manualCertificateId.trim()) {
      certificateId = manualCertificateId.trim().toUpperCase();
      if (!/^[A-Z0-9_-]{3,60}$/.test(certificateId)) {
        return res.status(400).json({
          success: false,
          message: 'Certificate ID must be 3-60 characters (letters, numbers, hyphens, or underscores only).',
        });
      }
      const idTaken = await Certificate.findOne({ certificateId }).lean();
      if (idTaken) {
        return res.status(409).json({
          success: false,
          message: `Certificate ID "${certificateId}" already exists. Please use a unique ID.`,
        });
      }
    } else {
      certificateId = await generateCertificateId();
    }
    const websiteOrigin = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',')[0].trim();
    const verificationUrl = `${websiteOrigin}/Home/VerifyCertificate?id=${encodeURIComponent(certificateId)}`;

    const certificate = await Certificate.create({
      certificateId,
      studentName: resolvedName,
      studentEmail: resolvedEmail,
      studentCustomId: studentCustomId || otr?.otrNumber || '',
      user: student?._id || null,
      otrProfile: otr?._id || null,
      course: course?._id || null,
      courseTitle: resolvedCourseTitle,
      batch: batchId || null,
      assessment: assessmentId || null,
      submission: submissionId || null,
      certificateType,
      gradeOrScore,
      category: category || 'General Academic',
      themeConfig: themeConfig || null,
      templateConfig: templateConfig || null,
      issueDate: issueDate ? new Date(issueDate) : new Date(),
      trainingStartDate: trainingStartDate ? new Date(trainingStartDate) : null,
      trainingEndDate: trainingEndDate ? new Date(trainingEndDate) : null,
      duration: duration || '',
      verificationUrl,
      qrCodeData: verificationUrl,
      issuedBy: req.user.id,
    });

    // In-app notification (only when linked to a registered student user)
    if (student?._id) {
      try {
        await Notification.create({
          recipient: student._id,
          targetRole: 'STUDENT',
          title: 'Certificate Issued',
          message: `Your ${certificateType.replace(/_/g, ' ')} certificate (${certificateId}) for ${resolvedCourseTitle} has been issued.`,
          type: 'CERTIFICATE',
          link: '/student/certificates',
        });
        certificate.notificationStatus = 'SENT';
        certificate.notificationError = '';
      } catch (notifErr) {
        certificate.notificationStatus = 'FAILED';
        certificate.notificationError = notifErr?.message || 'Failed to create in-app notification';
      }
    } else {
      certificate.notificationStatus = 'SENT';
    }

    // Email notification (if configured)
    const emailHealth = getEmailHealthStatus();
    if (emailHealth?.configured && resolvedEmail) {
      try {
        await sendEmail({
          to: resolvedEmail,
          subject: `BLA Certificate Issued (#${certificateNumber}) - ${certificateId}`,
          html: `<p>Dear ${certificate.studentName},</p><p>This is to confirm that your <strong>Certificate #${certificateNumber}</strong> (<strong>${certificateType.replace(/_/g, ' ')}</strong>) has been officially issued by Barrownz Learning Academy.</p><p><strong>Certificate ID:</strong> ${certificateId}<br/><strong>Certificate Type:</strong> ${certificateType.replace(/_/g, ' ')}<br/><strong>Course:</strong> ${resolvedCourseTitle}<br/><strong>Total Certificates Issued to This Email:</strong> ${certificateNumber}</p><p>Please contact Barrownz Learning Academy HR / Administration to collect your certificate.</p><p>Thank you,<br/>Barrownz Learning Academy</p>`,
        });
        certificate.emailStatus = 'SENT';
        certificate.emailError = '';
      } catch (emailErr) {
        certificate.emailStatus = 'FAILED';
        certificate.emailError = emailErr?.message || 'Failed to send certificate email';
      }
    } else {
      certificate.emailStatus = 'SKIPPED';
      certificate.emailError = emailHealth?.configured ? 'Student email missing' : 'Email service not configured';
    }
    await certificate.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'CERTIFICATE_ISSUED',
      targetCollection: 'certificates',
      targetId: certificate._id,
      details: {
        certificateId,
        studentEmail: resolvedEmail,
        courseCode: course?.code || 'MANUAL',
        certificateType,
      },
    });

    return res.status(201).json({
      success: true,
      message: `Certificate ${certificateId} issued successfully (Certificate #${certificateNumber} for ${resolvedEmail || certificate.studentName})`,
      certificate,
      certificateNumber,
      totalForEmail: certificateNumber,
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A certificate with this Certificate ID already exists.',
      });
    }
    return next(err);
  }
}

export async function updateCertificate(req, res, next) {
  try {
    const certificate = await Certificate.findOne({ _id: req.params.id, isDeleted: { $ne: true } });
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    const {
      studentName,
      studentEmail,
      studentCustomId,
      courseTitle,
      certificateType,
      gradeOrScore,
      duration,
      trainingStartDate,
      trainingEndDate,
      issueDate,
      studentStream,
      studentCollege,
    } = req.body;

    if (studentName !== undefined) certificate.studentName = studentName;
    if (studentEmail !== undefined) certificate.studentEmail = studentEmail;
    if (studentCustomId !== undefined) certificate.studentCustomId = studentCustomId;
    if (courseTitle !== undefined) certificate.courseTitle = courseTitle;
    if (certificateType !== undefined) certificate.certificateType = certificateType;
    if (gradeOrScore !== undefined) certificate.gradeOrScore = gradeOrScore;
    if (duration !== undefined) certificate.duration = duration;
    if (trainingStartDate !== undefined) {
      certificate.trainingStartDate = trainingStartDate ? new Date(trainingStartDate) : null;
    }
    if (trainingEndDate !== undefined) {
      certificate.trainingEndDate = trainingEndDate ? new Date(trainingEndDate) : null;
    }
    if (issueDate !== undefined && issueDate) {
      certificate.issueDate = new Date(issueDate);
    }
    if (studentStream !== undefined || studentCollege !== undefined) {
      certificate.templateConfig = {
        ...(certificate.templateConfig || {}),
        ...(studentStream !== undefined ? { studentStream } : {}),
        ...(studentCollege !== undefined ? { studentCollege } : {}),
      };
    }

    await certificate.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'CERTIFICATE_UPDATED',
      targetCollection: 'certificates',
      targetId: certificate._id,
      details: { certificateId: certificate.certificateId },
    });

    return res.status(200).json({
      success: true,
      message: `Certificate ${certificate.certificateId} updated successfully`,
      certificate,
    });
  } catch (err) {
    return next(err);
  }
}

export async function softDeleteCertificate(req, res, next) {
  try {
    const certificate = await Certificate.findOne({ _id: req.params.id, isDeleted: { $ne: true } });
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    certificate.isDeleted = true;
    certificate.deletedAt = new Date();
    certificate.deletedBy = req.user.id;
    await certificate.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'CERTIFICATE_SOFT_DELETED',
      targetCollection: 'certificates',
      targetId: certificate._id,
      details: { certificateId: certificate.certificateId },
    });

    return res.status(200).json({
      success: true,
      message: `Certificate ${certificate.certificateId} disabled from screen (retained in database)`,
    });
  } catch (err) {
    return next(err);
  }
}

export async function restoreDeletedCertificate(req, res, next) {
  try {
    const certificate = await Certificate.findById(req.params.id);
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    certificate.isDeleted = false;
    certificate.deletedAt = null;
    certificate.deletedBy = null;
    await certificate.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'CERTIFICATE_RESTORED',
      targetCollection: 'certificates',
      targetId: certificate._id,
      details: { certificateId: certificate.certificateId },
    });

    return res.status(200).json({
      success: true,
      message: `Certificate ${certificate.certificateId} restored`,
      certificate,
    });
  } catch (err) {
    return next(err);
  }
}

export async function revokeCertificate(req, res, next) {
  try {
    const { isRevoked, revocationReason } = req.body;
    const certificate = await Certificate.findById(req.params.id);
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    certificate.isRevoked = Boolean(isRevoked);
    certificate.revocationReason = isRevoked ? revocationReason || 'Revoked by administration' : '';
    await certificate.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: isRevoked ? 'CERTIFICATE_REVOKED' : 'CERTIFICATE_REINSTATED',
      targetCollection: 'certificates',
      targetId: certificate._id,
      details: { certificateId: certificate.certificateId, revocationReason: certificate.revocationReason },
    });

    return res.status(200).json({
      success: true,
      message: isRevoked ? 'Certificate revoked' : 'Certificate reinstated',
      certificate,
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A certificate with this Certificate ID already exists.',
      });
    }
    return next(err);
  }
}

export async function verifyCertificatePublic(req, res, next) {
  try {
    const certId = String(req.params.certificateId || '').trim().toUpperCase();
    if (!certId) {
      return res.status(400).json({ success: false, message: 'Certificate ID is required' });
    }

    const certificate = await Certificate.findOne({ certificateId: certId })
      .populate('course', 'title code duration')
      .populate('batch', 'name code')
      .populate('otrProfile', 'otrNumber')
      .lean();

    if (!certificate || certificate.isDeleted) {
      return res.status(404).json({
        success: false,
        message: 'No certificate found matching this serial number',
      });
    }

    return res.status(200).json({
      success: true,
      verified: !certificate.isRevoked,
      certificate: {
        certificateId: certificate.certificateId,
        studentName: certificate.studentName,
        otrNumber: certificate.otrProfile?.otrNumber || null,
        courseTitle: certificate.course?.title || certificate.courseTitle || 'N/A',
        courseCode: certificate.course?.code || '',
        batchName: certificate.batch?.name || null,
        certificateType: certificate.certificateType,
        gradeOrScore: certificate.gradeOrScore,
        duration: certificate.duration || certificate.course?.duration || '',
        trainingStartDate: certificate.trainingStartDate || null,
        trainingEndDate: certificate.trainingEndDate || null,
        studentStream: certificate.templateConfig?.studentStream || '',
        studentCollege: certificate.templateConfig?.studentCollege || '',
        themeConfig: certificate.themeConfig || null,
        templateConfig: certificate.templateConfig || null,
        issueDate: certificate.issueDate,
        isRevoked: certificate.isRevoked,
        revocationReason: certificate.isRevoked ? certificate.revocationReason : '',
      },
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A certificate with this Certificate ID already exists.',
      });
    }
    return next(err);
  }
}

export async function retryCertificateNotification(req, res, next) {
  try {
    const certificate = await Certificate.findById(req.params.id)
      .populate('user', 'name email')
      .populate('course', 'title');
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    if (certificate.user && certificate.notificationStatus !== 'SENT') {
      try {
        await Notification.create({
          recipient: certificate.user._id,
          targetRole: 'STUDENT',
          title: 'Certificate Issued',
          message: `Your ${certificate.certificateType.replace(/_/g, ' ')} certificate (${certificate.certificateId}) for ${certificate.course?.title || 'your course'} has been issued.`,
          type: 'CERTIFICATE',
          link: '/student/certificates',
        });
        certificate.notificationStatus = 'SENT';
        certificate.notificationError = '';
      } catch (notifErr) {
        certificate.notificationStatus = 'FAILED';
        certificate.notificationError = notifErr?.message || 'Failed to create in-app notification';
      }
    }

    const emailHealth = getEmailHealthStatus();
    if (emailHealth?.configured && certificate.user?.email && certificate.emailStatus !== 'SENT') {
      try {
        await sendEmail({
          to: certificate.user.email,
          subject: `BLA Certificate Issued - ${certificate.certificateId}`,
          html: `<p>Dear ${certificate.studentName},</p><p>This is to confirm that your <strong>${certificate.certificateType.replace(/_/g, ' ')}</strong> certificate (<strong>${certificate.certificateId}</strong>) for <strong>${certificate.course?.title || certificate.courseTitle || 'your course'}</strong> has been officially issued.</p><p>Please contact Barrownz Learning Academy (HR / Administration) to collect your certificate.</p><p>Regards,<br/>Barrownz Learning Academy</p>`,
        });
        certificate.emailStatus = 'SENT';
        certificate.emailError = '';
      } catch (emailErr) {
        certificate.emailStatus = 'FAILED';
        certificate.emailError = emailErr?.message || 'Failed to send certificate email';
      }
    }

    await certificate.save();
    return res.status(200).json({
      success: true,
      message: 'Notification retry completed',
      certificate,
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A certificate with this Certificate ID already exists.',
      });
    }
    return next(err);
  }
}
