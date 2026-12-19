import crypto from 'crypto';
import mongoose from 'mongoose';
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
import { certificateVerificationUrl, generateCertificateId } from '../utils/certificateGenerator.js';
import { logAudit } from '../utils/auditLogger.js';
import { sendEmail, getEmailHealthStatus } from '../utils/messaging.js';
import { CertificateSettings } from '../models/CertificateSettings.js';
import { DEFAULT_CERTIFICATE_TEMPLATES, getCertificateTemplate, getCertificateTemplateVersion, isTrainingCertificateType, normalizeCertificateEvent, resolveCertificateTemplate } from '../utils/certificateTemplates.js';

const DEFAULT_CERTIFICATE_TEMPLATE = DEFAULT_CERTIFICATE_TEMPLATES.TRAINING_COMPLETION;

export async function getCertificateAdminSettings(_req, res, next) {
  try {
    const settings = await CertificateSettings.findOne({ key: 'global' }).lean()
      || { manualStudentCertificateEnabled: false, templateVersion: 1 };
    const templateConfigs = Object.fromEntries(Object.keys(DEFAULT_CERTIFICATE_TEMPLATES)
      .map((type) => [type, getCertificateTemplate(settings, type)]));
    return res.json({ success: true, settings: { ...settings, templateConfig: templateConfigs.TRAINING_COMPLETION, templateConfigs } });
  } catch (err) { return next(err); }
}

export async function updateManualMode(req, res, next) {
  try {
    const settings = await CertificateSettings.findOneAndUpdate({ key: 'global' }, { $set: {
      manualStudentCertificateEnabled: req.body.manualStudentCertificateEnabled,
      manualModeUpdatedBy: req.user.id, manualModeUpdatedAt: new Date(),
    }, $setOnInsert: { templateConfig: DEFAULT_CERTIFICATE_TEMPLATE } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
    await logAudit({ req, actor: req.user.id, actorEmail: req.user.email, role: req.user.roleName,
      action: 'MANUAL_STUDENT_CERTIFICATE_MODE_CHANGED', targetCollection: 'certificate_settings', targetId: settings._id,
      details: { enabled: settings.manualStudentCertificateEnabled } });
    return res.json({ success: true, settings });
  } catch (err) { return next(err); }
}

export async function updateCertificateTemplate(req, res, next) {
  try {
    const type = req.body.certificateType || 'TRAINING_COMPLETION';
    const templatePath = `templateVersions.${type}`;
    const template = { $literal: req.body.templateConfig };
    const training = type === 'TRAINING_COMPLETION';
    const version = { $add: [{ $ifNull: [`$${templatePath}`, training ? { $ifNull: ['$templateVersion', 1] } : 1] }, 1] };
    const settings = await CertificateSettings.findOneAndUpdate({ key: 'global' }, [{ $set: {
      manualStudentCertificateEnabled: { $ifNull: ['$manualStudentCertificateEnabled', false] },
      [`templateConfigs.${type}`]: template, [templatePath]: version,
      ...(training ? { templateConfig: template, templateVersion: version } : {}),
      templateUpdatedBy: req.user.id, templateUpdatedAt: new Date(),
    } }], { upsert: true, returnDocument: 'after', updatePipeline: true, setDefaultsOnInsert: false });
    await logAudit({ req, actor: req.user.id, actorEmail: req.user.email, role: req.user.roleName,
      action: 'CERTIFICATE_TEMPLATE_UPDATED', targetCollection: 'certificate_settings', targetId: settings._id,
      details: { templateVersion: settings.templateVersions[type], certificateType: type } });
    return getCertificateAdminSettings(req, res, next);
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
    const templateConfig = { ...getCertificateTemplate(settings, certificateType), ...data.templateConfig };
    if (training && data.trainingStartDate && data.trainingEndDate) {
      const start = new Date(data.trainingStartDate);
      const end = new Date(data.trainingEndDate);
      if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end < start) {
        return res.status(400).json({ success: false, message: 'Training End Date cannot be earlier than Training Start Date.' });
      }
    }
    const certificateId = data.certificateId?.toUpperCase() || await generateCertificateId(Number(data.issueDate.slice(0, 4)));
    const verificationUrl = certificateVerificationUrl(certificateId);
    const manualStudentSnapshot = {
      studentName: data.studentName, courseName: training ? data.courseTitle : '', duration: training ? data.duration : '',
      trainingStartDate: training ? data.trainingStartDate : null, trainingEndDate: training ? data.trainingEndDate : null,
      certificateType, eventData: data.eventData || {}, gradeOrScore: hasScore ? (data.gradeOrScore || data.eventData?.score || data.eventData?.grade || '') : '',
      issueDate: data.issueDate, studentEmail: data.studentEmail || '', contactNumber: data.contactNumber || '',
      institutionName: data.institutionName || '', remarks: data.remarks || '',
    };
    const eventData = normalizeCertificateEvent(data.eventData, certificateType, data.courseTitle, manualStudentSnapshot.gradeOrScore);
    manualStudentSnapshot.eventData = eventData;
    const issuedTemplateConfig = resolveCertificateTemplate(templateConfig, {
      studentName: data.studentName, courseName: training ? data.courseTitle : '', trainingDuration: training ? data.duration : '',
      startDate: data.trainingStartDate, endDate: data.trainingEndDate, issueDate: data.issueDate,
      certificateId, qrCode: verificationUrl, ...eventData,
    }, certificateType);
    const issuanceFingerprint = crypto.createHash('sha256').update([
      'MANUAL_STUDENT', data.studentName.trim().toLowerCase(), data.studentEmail || data.contactNumber || data.institutionName || '',
      certificateType, JSON.stringify(eventData), training ? data.courseTitle : '',
      training ? data.trainingStartDate : '', training ? data.trainingEndDate : '', training ? data.duration : '', data.issueDate,
    ].join('|')).digest('hex');
    const templateVersion = getCertificateTemplateVersion(settings, certificateType);
    const issuedContentSnapshot = { ...manualStudentSnapshot, certificateId, templateConfig: issuedTemplateConfig, templateVersion,
      themeConfig: data.themeConfig || null, verificationUrl };
    if (data.otp && !(await consumeCertificateOtp(req, data.studentEmail, data.otp))) {
      return res.status(400).json({ success: false, message: 'Verify a current student OTP before issuing, or request a new code.' });
    }
    const certificate = await Certificate.create({ certificateId, sourceType: 'MANUAL_STUDENT_CERTIFICATE',
      manualStudentSnapshot, issuedContentSnapshot, templateVersion, issuanceFingerprint,
      studentName: data.studentName, studentEmail: data.studentEmail || '', studentCustomId: data.studentCustomId || '', courseTitle: training ? data.courseTitle : '',
      duration: training ? data.duration : '', trainingStartDate: training ? new Date(`${data.trainingStartDate}T00:00:00.000Z`) : null,
      trainingEndDate: training ? new Date(`${data.trainingEndDate}T00:00:00.000Z`) : null, issueDate: new Date(`${data.issueDate}T00:00:00.000Z`),
      certificateType, eventData, gradeOrScore: manualStudentSnapshot.gradeOrScore, themeConfig: data.themeConfig || null, templateConfig: issuedTemplateConfig,
      verificationUrl, qrCodeData: verificationUrl, issuedBy: req.user.id, user: null, otrProfile: null, course: null });
    await deliverCertificateEmail(certificate, data.studentEmail);
    await certificate.save();
    await logAudit({ req, actor: req.user.id, actorEmail: req.user.email, role: req.user.roleName,
      action: 'MANUAL_STUDENT_CERTIFICATE_ISSUED', targetCollection: 'certificates', targetId: certificate._id,
      details: { certificateId, sourceType: 'MANUAL_STUDENT_CERTIFICATE', certificateType } });
    return res.status(201).json({ success: true, certificate });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ success: false, message: err?.keyPattern?.issuanceFingerprint ? 'This manual certificate has already been issued. Find it in certificate history.' : 'This certificate ID already exists. Choose another ID or leave it blank to generate one.' });
    return next(err);
  }
}

export async function listResults(req, res, next) {
  try {
    const { assessmentId } = req.query;
    if (assessmentId && !mongoose.isObjectIdOrHexString(assessmentId)) {
      return res.status(400).json({ success: false, message: 'Select a valid assessment.' });
    }
    const filter = {
      status: { $in: ['SUBMITTED', 'AUTO_SUBMITTED', 'DISQUALIFIED'] },
    };

    if (assessmentId) {
      filter.assessment = assessmentId;
    }

    if (req.user.roleName === 'STUDENT') {
      filter.student = req.user.id;
      const enabledAssessmentIds = await Assessment.find({
        ...(assessmentId ? { _id: assessmentId } : {}),
        isEnabled: { $ne: false },
      }).select('_id').lean();
      filter.assessment = { $in: enabledAssessmentIds.map((assessment) => assessment._id) };
    } else if (req.user.roleName === 'TRAINER') {
      const trainerBatches = await Batch.find({
        $or: [{ trainer: req.user.id }, { coTrainers: req.user.id }],
      })
        .select('_id course')
        .lean();
      const batchIds = trainerBatches.map((b) => b._id);
      const courseIds = trainerBatches.map((b) => b.course).filter(Boolean);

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
      req.user.roleName === 'STUDENT' ? Promise.resolve([]) : PublicAssessmentAttempt.find(
        filter.assessment ? { assessment: filter.assessment } : {},
      )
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
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('Certificate OTP service is not configured.');
  return crypto.createHmac('sha256', secret).update(`CERT_OTP:${email}:${otp}`).digest('hex');
}

function certificateOtpTarget(req, email) {
  return `certificate:${req.user.id}:${email.toLowerCase()}`;
}

function activeCertificateOtp(req, email) {
  return {
    channel: 'EMAIL',
    target: certificateOtpTarget(req, email),
    consumed: false,
    expiresAt: { $gt: new Date() },
    attempts: { $lt: 5 },
  };
}

async function consumeCertificateOtp(req, email, otp) {
  if (!email) return false;
  return VerificationOTP.findOneAndUpdate(
    { ...activeCertificateOtp(req, email), otpHash: hashCertOtp(email, otp), verified: true },
    { $set: { consumed: true, consumedAt: new Date() } },
  );
}

function escapeEmailText(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value || '').replace(/[&<>"']/g, (character) => entities[character]);
}

async function deliverCertificateEmail(certificate, email) {
  const configured = getEmailHealthStatus()?.configured;
  if (!email || !configured) {
    certificate.emailStatus = 'SKIPPED';
    certificate.emailError = email ? 'Email service is not configured' : 'Recipient email is missing';
    return;
  }
  const name = escapeEmailText(certificate.studentName);
  const id = escapeEmailText(certificate.certificateId);
  const url = escapeEmailText(certificateVerificationUrl(certificate.certificateId));
  try {
    await sendEmail({
      to: email,
      subject: 'BLA Certificate Issued - ' + certificate.certificateId,
      html: '<p>Dear ' + name + ',</p><p>Your Barrownz Learning Academy certificate <strong>' + id
        + '</strong> has been issued.</p><p><a href="' + url + '">Verify your certificate</a></p>',
    });
    certificate.emailStatus = 'SENT';
    certificate.emailError = '';
  } catch (error) {
    certificate.emailStatus = 'FAILED';
    certificate.emailError = error.message || 'Certificate email could not be sent';
  }
}

export async function sendCertificateOtp(req, res, next) {
  try {
    const { email, studentName } = req.body;
    const target = certificateOtpTarget(req, email);
    const existingOtp = await VerificationOTP.findOne({ channel: 'EMAIL', target }).lean();
    if (existingOtp?.lastSentAt && Date.now() - new Date(existingOtp.lastSentAt).getTime() < 30 * 1000) {
      return res.status(429).json({
        success: false,
        message: 'Please wait 30 seconds before requesting another OTP.',
      });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashCertOtp(email, otp);

    await VerificationOTP.findOneAndUpdate(
      { channel: 'EMAIL', target },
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
      { upsert: true, returnDocument: 'after' }
    );

    try {
      await sendEmail({
        to: email,
        subject: 'BLA Certificate Generation OTP',
        html: `<p>Dear ${escapeEmailText(studentName || 'Student')},</p><p>Your certificate verification code is <strong>${otp}</strong>.</p><p>This code is valid for 10 minutes.</p>`,
      });
    } catch {
      await VerificationOTP.deleteOne({ channel: 'EMAIL', target, otpHash });
      return res.status(502).json({
        success: false,
        message: 'Could not send the certificate OTP. Try again or ask an administrator to check email delivery.',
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
    const filter = activeCertificateOtp(req, email);
    const otpHash = hashCertOtp(email, otp);
    const record = await VerificationOTP.findOneAndUpdate(
      { ...filter, otpHash },
      { $set: { verified: true, verifiedAt: new Date() } },
    );
    if (!record) {
      await VerificationOTP.updateOne({ ...filter, otpHash: { $ne: otpHash } }, { $inc: { attempts: 1 } });
      const locked = await VerificationOTP.exists({ ...filter, attempts: { $gte: 5 } });
      return locked
        ? res.status(429).json({ success: false, message: 'Too many invalid OTP attempts. Request a new code.' })
        : res.status(400).json({ success: false, message: 'Invalid or expired OTP' });
    }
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

    if (!student) {
      return res.status(400).json({
        success: false,
        message: 'Select an active registered student. For a person without a student account, use Manual Student Entry.',
      });
    }
    if (student && (student.roleName !== 'STUDENT' || !student.isActive)) {
      return res.status(400).json({
        success: false,
        message: 'Student Account: This account is not an active STUDENT account. Please activate it or select another student.',
      });
    }

    const resolvedName = otr?.fullName || student.name;
    const resolvedEmail = student.email;
    const isTraining = isTrainingCertificateType(certificateType);
    const hasScore = ['ACHIEVEMENT', 'MERIT'].includes(certificateType);
    const resolvedCourseTitle = isTraining ? (course?.title || manualCourseTitle) : '';
    if (courseId && !course) {
      return res.status(400).json({ success: false, message: 'The selected LMS course is no longer available. Choose another course.' });
    }
    const [batch, assessment, submission] = await Promise.all([
      batchId ? Batch.findById(batchId).select('course').lean() : null,
      assessmentId ? Assessment.findById(assessmentId).select('course batch').lean() : null,
      submissionId ? TestSubmission.findById(submissionId).select('student assessment status').lean() : null,
    ]);
    if (batchId && (!batch || (course && String(batch.course) !== String(course._id)))) {
      return res.status(400).json({ success: false, message: 'Choose a batch that belongs to the selected course.' });
    }
    if (assessmentId && (!assessment
      || (course && assessment.course && String(assessment.course) !== String(course._id))
      || (batch && assessment.batch && String(assessment.batch) !== String(batch._id)))) {
      return res.status(400).json({ success: false, message: 'The selected assessment does not match this course or batch.' });
    }
    if (submissionId && (!submission || !assessmentId || String(submission.assessment) !== assessmentId
      || String(submission.student) !== String(student._id) || !['SUBMITTED', 'AUTO_SUBMITTED'].includes(submission.status))) {
      return res.status(400).json({ success: false, message: 'Choose a completed submission for this student and assessment.' });
    }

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

    const issuedOn = issueDate || new Date().toISOString().slice(0, 10);
    const score = hasScore ? (gradeOrScore || eventData?.score || eventData?.grade || '') : '';
    const issuedEvent = normalizeCertificateEvent(eventData, certificateType, manualCourseTitle, score);

    if (student && !allowAdditional) {
      const duplicateQuery = {
        user: student._id,
        certificateType,
        isRevoked: false,
        isDeleted: { $ne: true },
      };
      duplicateQuery.course = course?._id || null;
      if (assessmentId) duplicateQuery.assessment = assessmentId;
      if (submissionId) duplicateQuery.submission = submissionId;
      if (!isTraining && issuedEvent.eventDate) {
        duplicateQuery['eventData.eventDate'] = issuedEvent.eventDate;
        for (const key of ['assessmentName', 'workshopName', 'seminarName', 'eventTopic']) {
          if (issuedEvent[key]) duplicateQuery[`eventData.${key}`] = issuedEvent[key];
        }
      }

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
      certificateId = await generateCertificateId(Number(issuedOn.slice(0, 4)));
    }
    const verificationUrl = certificateVerificationUrl(certificateId);

    const settings = await CertificateSettings.findOne({ key: 'global' }).lean();
    const typeTemplate = { ...getCertificateTemplate(settings, certificateType), ...templateConfig };
    const issuedTemplateConfig = resolveCertificateTemplate(typeTemplate, {
      studentName: resolvedName, courseName: resolvedCourseTitle, trainingDuration: isTraining ? (duration || '') : '',
      startDate: trainingStartDate ? new Date(trainingStartDate).toISOString().slice(0, 10) : '',
      endDate: trainingEndDate ? new Date(trainingEndDate).toISOString().slice(0, 10) : '',
      issueDate: issuedOn, certificateId, qrCode: verificationUrl, ...issuedEvent,
    }, certificateType);
    const templateVersion = getCertificateTemplateVersion(settings, certificateType);
    const issuanceFingerprint = crypto.createHash('sha256').update([
      'MANUAL_ISSUE',
      String(student._id),
      resolvedName,
      certificateType,
      String(assessmentId || ''),
      String(submissionId || ''),
      String(course?._id || manualCourseTitle || ''),
      resolvedCourseTitle || '',
      isTraining ? String(trainingStartDate || '') : '',
      isTraining ? String(trainingEndDate || '') : '',
      isTraining ? duration : '',
      JSON.stringify(issuedEvent), issuedOn,
    ].join('|')).digest('hex');
    const issuedContentSnapshot = { certificateId, studentName: resolvedName, courseName: resolvedCourseTitle,
      duration: isTraining ? (duration || '') : '', trainingStartDate: isTraining ? (trainingStartDate || null) : null, trainingEndDate: isTraining ? (trainingEndDate || null) : null,
      certificateType, eventData: issuedEvent, gradeOrScore: score,
      issueDate: issuedOn, templateConfig: issuedTemplateConfig, themeConfig: themeConfig || null,
      templateVersion, verificationUrl };
    if (otp && !(await consumeCertificateOtp(req, resolvedEmail, otp))) {
      return res.status(400).json({ success: false, message: 'Verify a current student OTP before issuing, or request a new code.' });
    }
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
      gradeOrScore: score,
      eventData: issuedEvent,
      category: category || 'General Academic',
      themeConfig: themeConfig || null,
      templateConfig: issuedTemplateConfig,
      issueDate: new Date(issuedOn),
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
          message: `Your certificate (${certificateId}) has been issued.`,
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

    await deliverCertificateEmail(certificate, resolvedEmail);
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
        message: err.keyPattern?.issuanceFingerprint ? 'This certificate has already been issued. Find it in certificate history.' : 'This certificate ID already exists. Choose another ID or leave it blank to generate one.',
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
    if (certificate.trainingStartDate && certificate.trainingEndDate && certificate.trainingEndDate < certificate.trainingStartDate) {
      return res.status(400).json({ success: false, message: 'Training end date cannot be earlier than the start date.' });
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
    res.set?.('Cache-Control', 'no-store');
    const certId = String(req.params.certificateId || '').trim().toUpperCase();
    if (!certId) {
      return res.status(400).json({ success: false, message: 'Certificate ID is required' });
    }

    const certificate = await Certificate.findOne({ certificateId: certId, isDeleted: { $ne: true } })
      .populate('course', 'title code duration')
      .lean();

    if (!certificate) {
      return res.status(404).json({
        success: false,
        message: 'No certificate found matching this serial number',
      });
    }

    const snapshot = certificate.issuedContentSnapshot || {};
    const type = snapshot.certificateType || certificate.certificateType;
    const training = isTrainingCertificateType(type);
    const rawEvent = snapshot.eventData || certificate.eventData || {};
    const hasScore = ['ACHIEVEMENT', 'MERIT'].includes(type);
    const eventKeys = ['eventName', 'assessmentName', 'workshopName', 'seminarName', 'eventDate', 'eventVenue', 'eventTopic',
      'eventDuration', 'trainerName', 'speakerName', ...(hasScore ? ['score', 'grade', 'rank', 'achievement'] : [])];
    const eventData = training ? {} : Object.fromEntries(eventKeys
      .filter((key) => typeof rawEvent[key] === 'string' && rawEvent[key].trim())
      .map((key) => [key, rawEvent[key]]));

    return res.status(200).json({
      success: true,
      verified: !certificate.isRevoked,
      certificate: {
        certificateId: certificate.certificateId,
        studentName: snapshot.studentName || certificate.studentName,
        courseTitle: training ? (snapshot.courseName || snapshot.courseTitle || certificate.courseTitle || certificate.course?.title || '') : '',
        certificateType: type,
        category: certificate.category || '',
        gradeOrScore: hasScore ? (snapshot.gradeOrScore || certificate.gradeOrScore || '') : '',
        eventData,
        duration: training ? (snapshot.duration || certificate.duration || certificate.course?.duration || '') : '',
        trainingStartDate: training ? (snapshot.trainingStartDate || certificate.trainingStartDate || null) : null,
        trainingEndDate: training ? (snapshot.trainingEndDate || certificate.trainingEndDate || null) : null,
        issueDate: snapshot.issueDate || certificate.issueDate,
        isRevoked: certificate.isRevoked,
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
    const certificate = await Certificate.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
      .populate('user', 'name email')
      .populate('course', 'title');
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    if (certificate.isRevoked) {
      return res.status(409).json({ success: false, message: 'Reinstate this certificate before sending a notification.' });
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

    if (certificate.emailStatus !== 'SENT') {
      await deliverCertificateEmail(certificate, certificate.studentEmail || certificate.user?.email);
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
