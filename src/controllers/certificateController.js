import { Certificate } from '../models/Certificate.js';
import { TestSubmission } from '../models/TestSubmission.js';
import { Assessment } from '../models/Assessment.js';
import { Batch } from '../models/Batch.js';
import { Course } from '../models/Course.js';
import { User } from '../models/User.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { generateCertificateId } from '../utils/certificateGenerator.js';
import { logAudit } from '../utils/auditLogger.js';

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
    } else if (req.user.roleName === 'TRAINER') {
      const trainerBatches = await Batch.find({
        $or: [{ trainer: req.user.id }, { coTrainers: req.user.id }],
      })
        .select('_id course')
        .lean();
      const batchIds = trainerBatches.map((b) => b._id);
      const courseIds = trainerBatches.map((b) => b.course);

      const allowedAssessments = await Assessment.find({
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
    return next(err);
  }
}

export async function listCertificates(req, res, next) {
  try {
    const filter = {};
    if (req.user.roleName === 'STUDENT') {
      filter.user = req.user.id;
    }

    const certificates = await Certificate.find(filter)
      .populate('user', 'name email')
      .populate('otrProfile', 'otrNumber fullName')
      .populate('course', 'title code')
      .populate('batch', 'name code')
      .populate('assessment', 'title code')
      .populate('issuedBy', 'name')
      .sort({ issueDate: -1, createdAt: -1 })
      .lean();

    return res.status(200).json({ success: true, certificates });
  } catch (err) {
    return next(err);
  }
}

export async function issueCertificate(req, res, next) {
  try {
    const {
      studentId,
      courseId,
      batchId,
      assessmentId,
      submissionId,
      certificateType,
      gradeOrScore,
      issueDate,
      category,
      themeConfig,
      templateConfig,
    } = req.body;

    const [student, otr, course] = await Promise.all([
      User.findById(studentId).lean(),
      OTRProfile.findOne({ user: studentId }).lean(),
      Course.findById(courseId).lean(),
    ]);

    if (!student) {
      return res.status(404).json({ success: false, message: 'Student user not found' });
    }
    if (!course) {
      return res.status(404).json({ success: false, message: 'Course not found' });
    }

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

    const certificateId = await generateCertificateId();
    const websiteOrigin = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',')[0].trim();
    const verificationUrl = `${websiteOrigin}/Home/VerifyCertificate?id=${encodeURIComponent(certificateId)}`;

    const certificate = await Certificate.create({
      certificateId,
      studentName: otr?.fullName || student.name,
      user: student._id,
      otrProfile: otr?._id || null,
      course: course._id,
      batch: batchId || null,
      assessment: assessmentId || null,
      submission: submissionId || null,
      certificateType,
      gradeOrScore,
      category: category || 'General Academic',
      themeConfig: themeConfig || null,
      templateConfig: templateConfig || null,
      issueDate: issueDate ? new Date(issueDate) : new Date(),
      verificationUrl,
      qrCodeData: verificationUrl,
      issuedBy: req.user.id,
    });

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
        studentEmail: student.email,
        courseCode: course.code,
        certificateType,
      },
    });

    return res.status(201).json({
      success: true,
      message: `Certificate ${certificateId} issued successfully`,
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

    if (!certificate) {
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
        courseTitle: certificate.course?.title || 'N/A',
        courseCode: certificate.course?.code || '',
        batchName: certificate.batch?.name || null,
        certificateType: certificate.certificateType,
        gradeOrScore: certificate.gradeOrScore,
        issueDate: certificate.issueDate,
        isRevoked: certificate.isRevoked,
        revocationReason: certificate.isRevoked ? certificate.revocationReason : '',
      },
    });
  } catch (err) {
    return next(err);
  }
}
