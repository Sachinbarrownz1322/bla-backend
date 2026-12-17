import crypto from 'crypto';
import { Certificate } from '../models/Certificate.js';
import { VerificationOTP } from '../models/VerificationOTP.js';
import { TestSubmission } from '../models/TestSubmission.js';
import { PublicAssessmentAttempt } from '../models/PublicAssessmentAttempt.js';
import { Assessment } from '../models/Assessment.js';
import { Batch } from '../models/Batch.js';
import { Course } from '../models/Course.js';
import { User } from '../models/User.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { Notification } from '../models/Notification.js';
import { generateCertificateId } from '../utils/certificateGenerator.js';
import { logAudit } from '../utils/auditLogger.js';
import { sendEmail, getEmailHealthStatus } from '../utils/messaging.js';
import { CertificateSettings } from '../models/CertificateSettings.js';
import { DEFAULT_CERTIFICATE_TEMPLATES, getCertificateTemplate, getCertificateTemplateVersion, isTrainingCertificateType, resolveCertificateTemplate } from '../utils/certificateTemplates.js';
import { validateTrainingDuration } from '../utils/trainingDuration.js';

const DEFAULT_CERTIFICATE_TEMPLATE = DEFAULT_CERTIFICATE_TEMPLATES.TRAINING_COMPLETION;

export async function getCertificateAdminSettings(_req, res, next) {
  try {
    let settings = await CertificateSettings.findOne({ key: 'global' }).lean();
    if (!settings) settings = await CertificateSettings.create({ key: 'global', templateConfig: DEFAULT_CERTIFICATE_TEMPLATE });
    return res.json({ success: true, settings: { ...settings, templateConfig: settings.templateConfig || DEFAULT_CERTIFICATE_TEMPLATE,
      templateConfigs: { ...DEFAULT_CERTIFICATE_TEMPLATES, ...(settings.templateConfigs || {}) } } });
  } catch (err) { return next(err); }
}

export async function updateManualMode(req, res, next) {
  try {
    const settings = await CertificateSettings.findOneAndUpdate({ key: 'global' }, { $set: {
      manualStudentCertificateEnabled: req.body.manualStudentCertificateEnabled,
      manualModeUpdatedBy: req.user.id, manualModeUpdatedAt: new Date(),
    }, $setOnInsert: { templateConfig: DEFAULT_CERTIFICATE_TEMPLATE } }, { upsert: true, new: true, setDefaultsOnInsert: true });
    await logAudit({ req, actor: req.user.id, actorEmail: req.user.email, role: req.user.roleName,
      action: 'MANUAL_STUDENT_CERTIFICATE_MODE_CHANGED', targetCollection: 'certificate_settings', targetId: settings._id,
      details: { enabled: settings.manualStudentCertificateEnabled } });
    return res.json({ success: true, settings });
  } catch (err) { return next(err); }
}

export async function updateCertificateTemplate(req, res, next) {
  try {
    const old = await CertificateSettings.findOne({ key: 'global' });
    const type = req.body.certificateType || 'TRAINING_COMPLETION';
    const version = getCertificateTemplateVersion(old, type) + 1;
    const settings = await CertificateSettings.findOneAndUpdate({ key: 'global' }, { $set: {
      templateConfig: type === 'TRAINING_COMPLETION' ? req.body.templateConfig : (old?.templateConfig || DEFAULT_CERTIFICATE_TEMPLATE),
      [`templateConfigs.${type}`]: req.body.templateConfig, [`templateVersions.${type}`]: version,
      templateVersion: type === 'TRAINING_COMPLETION' ? version : (old?.templateVersion || 1),
      templateUpdatedBy: req.user.id, templateUpdatedAt: new Date(),
    } }, { upsert: true, new: true, setDefaultsOnInsert: true });
    await logAudit({ req, actor: req.user.id, actorEmail: req.user.email, role: req.user.roleName,
      action: 'CERTIFICATE_TEMPLATE_UPDATED', targetCollection: 'certificate_settings', targetId: settings._id,
      details: { templateVersion: version, certificateType: type } });
    return res.json({ success: true, settings });
  } catch (err) { return next(err); }
}

export async function issueManualStudentCertificate(req, res, next) {
  try {
    const settings = await CertificateSettings.findOne({ key: 'global' }).lean();
    if (!settings?.manualStudentCertificateEnabled) return res.status(403).json({ success: false, message: 'Manual student certificate mode is disabled' });
    const data = req.body;
    const certificateType = data.certificateType || 'TRAINING_COMPLETION';
    const training = isTrainingCertificateType(certificateType);
    const hasScore = ['ACHIEVEMENT', 'MERIT'].includes(certificateType);
    const templateConfig = data.templateConfig || getCertificateTemplate(settings, certificateType);
    if (training && data.trainingStartDate && data.trainingEndDate) {
      const start = new Date(data.trainingStartDate);
      const end = new Date(data.trainingEndDate);
      if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end < start) {
        return res.status(400).json({ success: false, message: 'Training End Date cannot be earlier than Training Start Date.' });
      }
    }
    const certificateId = await generateCertificateId();
    const websiteOrigin = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',')[0].trim();
    const verificationUrl = `${websiteOrigin}/Home/VerifyCertificate?id=${encodeURIComponent(certificateId)}`;
    const manualStudentSnapshot = {
      studentName: data.studentName, courseName: training ? data.courseTitle : '', duration: training ? data.duration : '',
      trainingStartDate: training ? data.trainingStartDate : null, trainingEndDate: training ? data.trainingEndDate : null,
      certificateType, eventData: data.eventData || {}, gradeOrScore: hasScore ? (data.gradeOrScore || data.eventData?.grade || '') : '',
      issueDate: data.issueDate, studentEmail: data.studentEmail || '', contactNumber: data.contactNumber || '',
      institutionName: data.institutionName || '', remarks: data.remarks || '',
    };
    const issuedTemplateConfig = resolveCertificateTemplate(templateConfig, {
      studentName: data.studentName, courseName: training ? data.courseTitle : '', trainingDuration: training ? data.duration : '',
      startDate: data.trainingStartDate, endDate: data.trainingEndDate, issueDate: data.issueDate,
      certificateId, qrCode: verificationUrl, ...(data.eventData || {}),
    }, certificateType);
    const issuanceFingerprint = crypto.createHash('sha256').update([
      data.studentName.trim().toLowerCase(), certificateType, JSON.stringify(data.eventData || {}), training ? data.courseTitle : '',
      training ? data.trainingStartDate : '', training ? data.trainingEndDate : '', data.issueDate,
    ].join('|')).digest('hex');
    const templateVersion = getCertificateTemplateVersion(settings, certificateType);
    const issuedContentSnapshot = { ...manualStudentSnapshot, certificateId, templateConfig: issuedTemplateConfig, templateVersion,
      themeConfig: data.themeConfig || null, verificationUrl };
    const certificate = await Certificate.create({ certificateId, sourceType: 'MANUAL_STUDENT_CERTIFICATE',
      manualStudentSnapshot, issuedContentSnapshot, templateVersion, issuanceFingerprint,
      studentName: data.studentName, studentEmail: data.studentEmail || '', courseTitle: training ? data.courseTitle : '',
      duration: training ? data.duration : '', trainingStartDate: training ? new Date(`${data.trainingStartDate}T00:00:00.000Z`) : null,
      trainingEndDate: training ? new Date(`${data.trainingEndDate}T00:00:00.000Z`) : null, issueDate: new Date(`${data.issueDate}T00:00:00.000Z`),
      certificateType, eventData: data.eventData || {}, gradeOrScore: manualStudentSnapshot.gradeOrScore, themeConfig: data.themeConfig || null, templateConfig: issuedTemplateConfig,
      verificationUrl, qrCodeData: verificationUrl, issuedBy: req.user.id, user: null, otrProfile: null, course: null });
    await logAudit({ req, actor: req.user.id, actorEmail: req.user.email, role: req.user.roleName,
      action: 'MANUAL_STUDENT_CERTIFICATE_ISSUED', targetCollection: 'certificates', targetId: certificate._id,
      details: { certificateId, sourceType: 'MANUAL_STUDENT_CERTIFICATE', certificateType } });
    return res.status(201).json({ success: true, certificate });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ success: false, message: err?.keyPattern?.issuanceFingerprint ? 'A manual certificate with these student, course, and training dates has already been issued.' : 'Certificate ID collision. Please retry.' });
    return next(err);
  }
}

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

    const [results, publicAttempts] = await Promise.all([
      TestSubmission.find(filter)
        .populate('student', 'name email phone')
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
        .lean(),
      PublicAssessmentAttempt.find({})
        .populate({
          path: 'assessment',
          select: 'title code totalMarks passingPercentage course batch',
          populate: [
            { path: 'course', select: 'title code' },
            { path: 'batch', select: 'name code' },
          ],
        })
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const mappedPublic = publicAttempts.map((a) => ({
      _id: a._id,
      student: { name: a.name, email: a.email, phone: a.phone },
      otrProfile: { otrNumber: a.college || a.course || 'PUBLIC', fullName: a.name },
      college: a.college || '',
      currentYear: a.currentYear || '',
      course: a.course || '',
      assessment: a.assessment,
      scoreObtained: a.score,
      percentage: a.percentage,
      isPassed: Boolean(a.passed),
      passed: Boolean(a.passed),
      proctorFlags: Array.isArray(a.proctorFlags) ? a.proctorFlags : [],
      restartCount: Number(a.restartCount || 0),
      submittedAt: a.createdAt,
      createdAt: a.createdAt,
      isPublicAttempt: true,
    }));

    const combinedResults = [...results, ...mappedPublic].sort(
      (a, b) => new Date(b.submittedAt || b.createdAt) - new Date(a.submittedAt || a.createdAt)
    );

    return res.status(200).json({ success: true, results: combinedResults });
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
      eventData,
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

    if (studentId && !student) {
      return res.status(400).json({
        success: false,
        message: 'Student Selection: Please select a valid active registered STUDENT account.',
      });
    }
    if (student && (student.roleName !== 'STUDENT' || !student.isActive)) {
      return res.status(400).json({
        success: false,
        message: 'Student Account: This account is not an active STUDENT account. Please activate it or select another student.',
      });
    }

    const resolvedName = otr?.fullName || student?.name || manualStudentName;
    const resolvedEmail = student?.email || manualStudentEmail || '';
    const isTraining = isTrainingCertificateType(certificateType);
    const hasScore = ['ACHIEVEMENT', 'MERIT'].includes(certificateType);
    const resolvedCourseTitle = isTraining ? (course?.title || manualCourseTitle) : '';

    if (!resolvedName) {
      return res.status(400).json({ success: false, message: 'Student name or valid studentId is required' });
    }
    if (isTraining && !resolvedCourseTitle) {
      return res.status(400).json({ success: false, message: 'Course title or valid courseId is required' });
    }
    if (isTraining && trainingStartDate && trainingEndDate) {
      const start = new Date(trainingStartDate);
      const end = new Date(trainingEndDate);
      if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end < start) {
        return res.status(400).json({ success: false, message: 'Training End Date cannot be earlier than Training Start Date.' });
      }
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

    if (student && !allowAdditional) {
      const duplicateQuery = {
        user: student._id,
        certificateType,
        isRevoked: false,
        isDeleted: { $ne: true },
      };
      if (course) duplicateQuery.course = course._id;
      if (assessmentId) duplicateQuery.assessment = assessmentId;
      if (submissionId) duplicateQuery.submission = submissionId;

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

    const settings = await CertificateSettings.findOne({ key: 'global' }).lean();
    const typeTemplate = templateConfig || getCertificateTemplate(settings, certificateType);
    const issuedTemplateConfig = resolveCertificateTemplate(typeTemplate, {
      studentName: resolvedName, courseName: resolvedCourseTitle, trainingDuration: isTraining ? (duration || '') : '',
      startDate: trainingStartDate ? new Date(trainingStartDate).toISOString().slice(0, 10) : '',
      endDate: trainingEndDate ? new Date(trainingEndDate).toISOString().slice(0, 10) : '',
      issueDate: issueDate || new Date().toISOString().slice(0, 10), certificateId, qrCode: verificationUrl, ...(eventData || {}),
    }, certificateType);
    const templateVersion = getCertificateTemplateVersion(settings, certificateType);
    const issuanceFingerprint = crypto.createHash('sha256').update([
      'MANUAL_ISSUE',
      String(student?._id || resolvedEmail || resolvedName),
      certificateType,
      String(assessmentId || ''),
      String(submissionId || ''),
      String(course?._id || manualCourseTitle || ''),
      isTraining ? String(trainingStartDate || '') : '',
      isTraining ? String(trainingEndDate || '') : '',
      String(issueDate || ''),
    ].join('|')).digest('hex');
    const issuedContentSnapshot = { certificateId, studentName: resolvedName, courseName: resolvedCourseTitle,
      duration: isTraining ? (duration || '') : '', trainingStartDate: isTraining ? (trainingStartDate || null) : null, trainingEndDate: isTraining ? (trainingEndDate || null) : null,
      certificateType, eventData: eventData || {}, gradeOrScore: hasScore ? (gradeOrScore || eventData?.grade || '') : '',
      issueDate: issueDate || new Date(), templateConfig: issuedTemplateConfig, themeConfig: themeConfig || null,
      templateVersion, verificationUrl };
    const certificate = await Certificate.create({
      certificateId,
      sourceType: 'REGISTERED_STUDENT_CERTIFICATE', issuedContentSnapshot, templateVersion,
      issuanceFingerprint,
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
      gradeOrScore: hasScore ? (gradeOrScore || eventData?.grade || '') : '',
      eventData: eventData || {},
      category: category || 'General Academic',
      themeConfig: themeConfig || null,
      templateConfig: issuedTemplateConfig,
      issueDate: issueDate ? new Date(issueDate) : new Date(),
      trainingStartDate: isTraining && trainingStartDate ? new Date(trainingStartDate) : null,
      trainingEndDate: trainingEndDate ? new Date(trainingEndDate) : null,
      duration: isTraining ? (duration || '') : '',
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
          subject: `BLA Certificate Issued - ${certificateId}`,
          html: `
            <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;">
              <div style="background:#ffffff;padding:28px;border-radius:10px;border:1px solid #e2e8f0;">
                <h2 style="margin:0 0 6px;color:#2E3192;font-size:20px;">Barrownz Learning Academy</h2>
                <p style="margin:0 0 18px;color:#64748b;font-size:13px;">Official Certificate Issued</p>
                <p style="margin:0 0 14px;color:#1e293b;font-size:14px;">Dear <strong>${certificate.studentName}</strong>,</p>
                <p style="margin:0 0 16px;color:#334155;font-size:14px;line-height:1.5;">
                  Aapka <strong>${certificateType.replace(/_/g, ' ')}</strong> certificate successfully generate ho chuka hai.
                </p>
                <div style="padding:14px 16px;margin:16px 0;background:#eef6fc;border:1px solid #bfdbfe;border-radius:8px;font-size:13px;color:#1e293b;line-height:1.7;">
                  <div><strong>Certificate ID:</strong> <span style="font-family:monospace;color:#1e3a8a;font-weight:700;">${certificateId}</span></div>
                  ${resolvedCourseTitle ? `<div><strong>Course / Program:</strong> ${resolvedCourseTitle}</div>` : ''}
                  <div><strong>Type:</strong> ${certificateType.replace(/_/g, ' ')}</div>
                </div>
                ${verificationUrl ? `<p style="margin:18px 0;"><a href="${verificationUrl}" style="display:inline-block;padding:10px 18px;background:#2E3192;color:#ffffff;text-decoration:none;border-radius:8px;font-size:13px;font-weight:700;">Verify Certificate Online</a></p>` : ''}
                <p style="margin:0;color:#475569;font-size:13px;line-height:1.5;">
                  Aap apna certificate online verify kar sakte hain ya Barrownz Learning Academy office se collect kar sakte hain. Adhik jankari ke liye hamare office me sampark karein.
                </p>
              </div>
            </div>
          `,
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

    if (certificate.issuedContentSnapshot || certificate.sourceType === 'MANUAL_STUDENT_CERTIFICATE') {
      return res.status(409).json({ success: false, message: 'Issued certificate content is immutable. Revoke and issue a corrected certificate.' });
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
        category: certificate.category || '',
        gradeOrScore: ['ACHIEVEMENT', 'MERIT'].includes(certificate.certificateType) ? certificate.gradeOrScore : '',
        eventData: certificate.eventData || certificate.issuedContentSnapshot?.eventData || {},
        duration: isTrainingCertificateType(certificate.certificateType) ? (certificate.duration || certificate.course?.duration || '') : '',
        trainingStartDate: isTrainingCertificateType(certificate.certificateType) ? (certificate.trainingStartDate || null) : null,
        trainingEndDate: isTrainingCertificateType(certificate.certificateType) ? (certificate.trainingEndDate || null) : null,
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
