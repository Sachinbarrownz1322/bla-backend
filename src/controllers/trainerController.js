import { Batch } from '../models/Batch.js';
import { Assessment } from '../models/Assessment.js';
import { StudentDocument } from '../models/StudentDocument.js';
import fs from 'node:fs';
import path from 'node:path';
import { PRIVATE_DOCUMENTS_DIR } from '../middleware/uploadDocument.js';

function trainerScope(user) {
  if (user.roleName === 'SUPER_ADMIN' || user.roleName === 'ADMIN') {
    return {};
  }
  return { $or: [{ trainer: user.id }, { coTrainers: user.id }] };
}

export async function getTrainerDashboard(req, res, next) {
  try {
    const scope = trainerScope(req.user);
    const batches = await Batch.find(scope)
      .populate('course', 'code title category durationWeeks syllabusUrl')
      .sort({ startDate: -1 })
      .lean();

    const batchIds = batches.map((b) => b._id);
    const totalStudents = batches.reduce(
      (sum, b) => sum + (b.students?.filter((s) => s.status === 'ACTIVE').length || 0),
      0
    );

    const assessmentsCount = await Assessment.countDocuments({ batch: { $in: batchIds } });

    return res.status(200).json({
      success: true,
      stats: {
        assignedBatches: batches.length,
        activeStudents: totalStudents,
        assessmentsCount,
      },
      batches,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getTrainerBatches(req, res, next) {
  try {
    const scope = trainerScope(req.user);
    const batches = await Batch.find(scope)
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

export async function getTrainerBatchStudents(req, res, next) {
  try {
    const scope = trainerScope(req.user);
    const batch = await Batch.findOne({ _id: req.params.batchId, ...scope })
      .populate('course', 'code title')
      .populate('students.student', 'name email phone isActive')
      .populate('students.otrProfile', 'otrNumber fullName trainingTrack status')
      .lean();

    if (!batch) {
      return res.status(404).json({
        success: false,
        message: 'Batch not found or not assigned to you',
      });
    }

    return res.status(200).json({
      success: true,
      batch: {
        _id: batch._id,
        code: batch.code,
        name: batch.name,
        course: batch.course,
      },
      students: batch.students || [],
    });
  } catch (err) {
    return next(err);
  }
}

export async function getTrainerStudentDocuments(req, res, next) {
  try {
    const batchScope = req.user.roleName === 'HR'
      ? { createdBy: req.user.id }
      : trainerScope(req.user);
    const batches = await Batch.find(batchScope).select('students').lean();
    const studentIds = [...new Set(batches.flatMap((b) => (b.students || []).map((s) => String(s?.student?._id || s?.student || s))).filter((id) => /^[a-f\d]{24}$/i.test(id)))];
    if (studentIds.length === 0 && ['TRAINER', 'HR'].includes(req.user.roleName)) {
      return res.status(200).json({ success: true, documents: [] });
    }
    const filter = ['TRAINER', 'HR'].includes(req.user.roleName)
      ? { user: { $in: studentIds } }
      : {};
    const documents = await StudentDocument.find(filter)
      .populate({ path: 'otrProfile', select: 'otrNumber user', populate: { path: 'user', select: 'name email phone' } })
      .populate('verifiedBy', 'name roleName')
      .sort({ createdAt: -1 })
      .lean();
    return res.status(200).json({ success: true, documents });
  } catch (err) {
    return next(err);
  }
}

export async function downloadStudentDocumentForStaff(req, res, next) {
  try {
    const doc = await StudentDocument.findById(req.params.id).lean();
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    if (['TRAINER', 'HR'].includes(req.user.roleName)) {
      const batchScope = req.user.roleName === 'HR'
        ? { createdBy: req.user.id }
        : trainerScope(req.user);
      const assigned = await Batch.exists({
        ...batchScope,
        'students.student': doc.user,
      });
      if (!assigned) {
        return res.status(403).json({ success: false, message: 'Access denied: document belongs to a student outside your authorized batches.' });
      }
    }
    const safeKey = path.basename(doc.storageKey || '');
    if (!safeKey) {
      return res.status(404).json({ success: false, message: 'File not available in storage.' });
    }
    const resolvedPath = path.resolve(PRIVATE_DOCUMENTS_DIR, safeKey);
    if (!resolvedPath.startsWith(PRIVATE_DOCUMENTS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      return res.status(404).json({ success: false, message: 'File not found on server.' });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    return res.download(resolvedPath, path.basename(doc.fileName || safeKey));
  } catch (err) {
    return next(err);
  }
}

export async function reviewTrainerStudentDocument(req, res, next) {
  try {
    const allowed = ['PENDING', 'APPROVED', 'REJECTED', 'RESUBMISSION_REQUIRED'];
    const status = String(req.body?.status || '').trim().toUpperCase();
    const remarks = String(req.body?.remarks || '').trim();
    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid document status.' });
    }
    if ((status === 'REJECTED' || status === 'RESUBMISSION_REQUIRED') && !remarks) {
      return res.status(400).json({ success: false, message: 'Remarks are required when rejecting or requesting resubmission.' });
    }

    const doc = await StudentDocument.findById(req.params.id);
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    if (['TRAINER', 'HR'].includes(req.user.roleName)) {
      const batchScope = req.user.roleName === 'HR'
        ? { createdBy: req.user.id }
        : trainerScope(req.user);
      const assigned = await Batch.exists({
        ...batchScope,
        'students.student': doc.user,
      });
      if (!assigned) {
        return res.status(403).json({ success: false, message: 'Access denied: student is outside your authorized batches.' });
      }
    }
    doc.status = status;
    doc.remarks = remarks;
    doc.verifiedBy = req.user.id;
    doc.verifiedAt = new Date();
    doc.isVerified = status === 'APPROVED';
    await doc.save();

    return res.status(200).json({ success: true, document: doc });
  } catch (err) {
    return next(err);
  }
}
