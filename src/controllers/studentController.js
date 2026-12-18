import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { PRIVATE_DOCUMENTS_DIR } from '../middleware/uploadDocument.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { Batch } from '../models/Batch.js';
import { Attendance } from '../models/Attendance.js';
import { Assessment } from '../models/Assessment.js';
import { Certificate } from '../models/Certificate.js';
import { StudentDocument } from '../models/StudentDocument.js';
import { logAudit } from '../utils/auditLogger.js';

export const updateStudentProfileSchema = z.object({
  alternatePhone: z
    .string()
    .trim()
    .refine((v) => !v || /^(?:\+91|91|0)?[6-9]\d{9}$/.test(v), 'Valid 10-digit Indian phone required')
    .optional(),
  address: z
    .object({
      street: z.string().trim().optional(),
      city: z.string().trim().min(2).optional(),
      district: z.string().trim().min(2).optional(),
      state: z.string().trim().min(2).optional(),
      pincode: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Valid 6-digit PIN code required').optional(),
    })
    .optional(),
  education: z
    .object({
      percentageOrCgpa: z.string().trim().optional(),
    })
    .optional(),
});

export async function getStudentDashboard(req, res, next) {
  try {
    const [otrProfile, batches, certificatesCount] = await Promise.all([
      req.user.otrProfile
        ? OTRProfile.findById(req.user.otrProfile).lean()
        : null,
      Batch.find({ 'students.student': req.user.id })
        .populate('course', 'code title category durationWeeks')
        .populate('trainer', 'name email')
        .lean(),
      Certificate.countDocuments({ user: req.user.id, isRevoked: false }),
    ]);

    const batchIds = batches.map((b) => b._id);
    const courseIds = batches.map((b) => b.course?._id).filter(Boolean);

    const [attendanceSessions, liveAssessments] = await Promise.all([
      Attendance.find({ batch: { $in: batchIds }, 'records.student': req.user.id }).lean(),
      Assessment.countDocuments({
        $or: [{ batch: { $in: batchIds } }, { course: { $in: courseIds } }],
        status: { $in: ['SCHEDULED', 'LIVE'] },
      }),
    ]);

    let presentCount = 0;
    for (const session of attendanceSessions) {
      const rec = session.records.find((r) => String(r.student) === String(req.user.id));
      if (rec && (rec.status === 'PRESENT' || rec.status === 'LATE')) {
        presentCount += 1;
      }
    }
    const attendancePercentage =
      attendanceSessions.length > 0
        ? Math.round((presentCount / attendanceSessions.length) * 100)
        : 0;

    return res.status(200).json({
      success: true,
      otrProfile: otrProfile || null,
      stats: {
        enrolledBatches: batches.length,
        attendancePercentage,
        totalSessions: attendanceSessions.length,
        liveAssessments,
        certificatesCount,
      },
      batches,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getStudentProfile(req, res, next) {
  try {
    if (!req.user.otrProfile) {
      return res.status(404).json({ success: false, message: 'No OTR profile linked to this user' });
    }
    const profile = await OTRProfile.findById(req.user.otrProfile).lean();
    if (!profile) {
      return res.status(404).json({ success: false, message: 'OTR profile not found' });
    }
    return res.status(200).json({
      success: true,
      profile,
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateStudentProfile(req, res, next) {
  try {
    if (!req.user.otrProfile) {
      return res.status(404).json({ success: false, message: 'No OTR profile linked to this user' });
    }

    const profile = await OTRProfile.findById(req.user.otrProfile);
    if (!profile) {
      return res.status(404).json({ success: false, message: 'OTR profile not found' });
    }

    const { alternatePhone, address, education } = req.body;
    if (alternatePhone !== undefined) profile.alternatePhone = alternatePhone;
    if (address) {
      const baseAddr = profile.address?.toObject ? profile.address.toObject() : (profile.address || {});
      profile.address = { ...baseAddr, ...address };
    }
    if (education?.percentageOrCgpa !== undefined) {
      profile.education.percentageOrCgpa = education.percentageOrCgpa;
    }

    await profile.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'STUDENT_PROFILE_UPDATED',
      targetCollection: 'otr_profiles',
      targetId: profile._id,
    });

    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      profile,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getStudentBatches(req, res, next) {
  try {
    const batches = await Batch.find({ 'students.student': req.user.id })
      .populate('course', 'code title category durationWeeks syllabusUrl')
      .populate('trainer', 'name email')
      .sort({ startDate: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: batches.length,
      batches,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getStudentDocuments(req, res, next) {
  try {
    if (!req.user.otrProfile) {
      return res.status(200).json({ success: true, documents: [] });
    }
    const documents = await StudentDocument.find({ otrProfile: req.user.otrProfile })
      .select('-storageKey')
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: documents.length,
      documents,
    });
  } catch (err) {
    return next(err);
  }
}

const ALLOWED_DOC_TYPES = ['MARKSHEET', 'COLLEGE_ID', 'PHOTO', 'SIGNATURE', 'CERTIFICATE', 'OTHER'];

export async function uploadStudentDocument(req, res, next) {
  try {
    if (!req.user.otrProfile) {
      if (req.file?.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(400).json({
        success: false,
        message: 'OTR profile is required before uploading documents.',
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Please select a file to upload.',
      });
    }

    const docType = String(req.body?.docType || '').toUpperCase().trim();
    if (!ALLOWED_DOC_TYPES.includes(docType)) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(400).json({
        success: false,
        message: `Invalid document type. Allowed: ${ALLOWED_DOC_TYPES.join(', ')}`,
      });
    }

    const safeOriginalName = path.basename(req.file.originalname || req.file.filename);
    const created = await StudentDocument.create({
      otrProfile: req.user.otrProfile,
      user: req.user.id,
      docType,
      fileName: safeOriginalName,
      fileUrl: `/api/student/documents/pending/download`,
      storageKey: req.file.filename,
      fileSize: req.file.size,
      mimeType: req.file.mimetype,
      isVerified: false,
    });

    created.fileUrl = `/api/student/documents/${created._id}/download`;
    await created.save();

    const responseDoc = created.toObject();
    delete responseDoc.storageKey;

    return res.status(201).json({
      success: true,
      message: 'Document uploaded successfully.',
      document: responseDoc,
    });
  } catch (err) {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    return next(err);
  }
}

export async function downloadStudentDocument(req, res, next) {
  try {
    if (!req.user.otrProfile) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const doc = await StudentDocument.findById(req.params.id).lean();
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    if (String(doc.otrProfile) !== String(req.user.otrProfile)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: you can only download your own documents.',
      });
    }

    const safeKey = path.basename(doc.storageKey || '');
    if (!safeKey) {
      return res.status(404).json({ success: false, message: 'File not available in storage.' });
    }

    const resolvedPath = path.resolve(PRIVATE_DOCUMENTS_DIR, safeKey);
    if (!resolvedPath.startsWith(PRIVATE_DOCUMENTS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      return res.status(404).json({ success: false, message: 'File not found on server.' });
    }

    return res.download(resolvedPath, path.basename(doc.fileName || safeKey));
  } catch (err) {
    return next(err);
  }
}

export async function deleteStudentDocument(req, res, next) {
  try {
    if (!req.user.otrProfile) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const doc = await StudentDocument.findById(req.params.id);
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    if (String(doc.otrProfile) !== String(req.user.otrProfile)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: you can only delete your own documents.',
      });
    }

    if (doc.isVerified) {
      return res.status(403).json({
        success: false,
        message: 'Verified documents cannot be deleted.',
      });
    }

    const safeKey = path.basename(doc.storageKey || '');
    if (safeKey) {
      const resolvedPath = path.resolve(PRIVATE_DOCUMENTS_DIR, safeKey);
      if (resolvedPath.startsWith(PRIVATE_DOCUMENTS_DIR + path.sep) && fs.existsSync(resolvedPath)) {
        fs.unlinkSync(resolvedPath);
      }
    }

    await doc.deleteOne();
    return res.status(200).json({
      success: true,
      message: 'Document deleted successfully.',
    });
  } catch (err) {
    return next(err);
  }
}
