import { Batch } from '../models/Batch.js';
import { Course } from '../models/Course.js';
import { User } from '../models/User.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { EnrollmentFee } from '../models/EnrollmentFee.js';
import { createEnrollmentFeeSnapshot } from '../utils/enrollmentSnapshot.js';
import { logAudit } from '../utils/auditLogger.js';

function buildBatchScopeFilter(user) {
  if (user.roleName === 'SUPER_ADMIN' || user.roleName === 'ADMIN') {
    return {};
  }
  if (user.roleName === 'HR') {
    return {};
  }
  if (user.roleName === 'TRAINER') {
    return { $or: [{ trainer: user.id }, { coTrainers: user.id }] };
  }
  return { 'students.student': user.id };
}

export async function listBatches(req, res, next) {
  try {
    const scopeFilter = buildBatchScopeFilter(req.user);
    const filter = { ...scopeFilter };
    if (req.query.status) filter.status = String(req.query.status).toUpperCase();
    if (req.query.course) filter.course = String(req.query.course);

    const batches = await Batch.find(filter)
      .populate('course', 'code title category durationWeeks')
      .populate('trainer', 'name email phone')
      .populate('coTrainers', 'name email')
      .populate('students.student', 'name email phone')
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

export async function getBatchById(req, res, next) {
  try {
    const scopeFilter = buildBatchScopeFilter(req.user);
    const batch = await Batch.findOne({ _id: req.params.id, ...scopeFilter })
      .populate('course', 'code title category durationWeeks')
      .populate('trainer', 'name email phone')
      .populate('coTrainers', 'name email')
      .populate('students.student', 'name email phone')
      .populate('students.student', 'name email phone')
      .populate('students.otrProfile', 'otrNumber fullName trainingTrack status')
      .lean();

    if (!batch) {
      return res.status(404).json({
        success: false,
        message: 'Batch not found or access denied',
      });
    }

    return res.status(200).json({
      success: true,
      batch,
    });
  } catch (err) {
    return next(err);
  }
}

export async function createBatch(req, res, next) {
  try {
    const data = req.body;

    const [existingCode, courseDoc, trainerDoc] = await Promise.all([
      Batch.findOne({ code: data.code }).lean(),
      Course.findById(data.course).lean(),
      User.findById(data.trainer).lean(),
    ]);

    if (existingCode) {
      return res.status(409).json({ success: false, message: 'Batch code already exists' });
    }
    if (!courseDoc) {
      return res.status(404).json({ success: false, message: 'Referenced course not found' });
    }
    if (!trainerDoc || !['TRAINER', 'ADMIN', 'SUPER_ADMIN'].includes(trainerDoc.roleName)) {
      return res.status(400).json({ success: false, message: 'Primary trainer must be an active Trainer or Admin user' });
    }

    const requiresAdminApproval = req.user.roleName === 'HR';
    const batch = await Batch.create({
      ...data,
      startDate: new Date(data.startDate),
      endDate: data.endDate ? new Date(data.endDate) : null,
      status: requiresAdminApproval ? 'PENDING_APPROVAL' : (data.status || 'UPCOMING'),
      approvalStatus: requiresAdminApproval ? 'PENDING' : 'APPROVED',
      createdBy: req.user.id,
      approvedBy: requiresAdminApproval ? null : req.user.id,
      approvedAt: requiresAdminApproval ? null : new Date(),
    });

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'BATCH_CREATED',
      targetCollection: 'batches',
      targetId: batch._id,
      details: { code: batch.code, course: batch.course, trainer: batch.trainer },
    });

    return res.status(201).json({
      success: true,
      message: requiresAdminApproval ? 'Batch created and awaiting Admin approval' : 'Batch created successfully',
      batch,
    });
  } catch (err) {
    return next(err);
  }
}

export async function approveOrRejectBatch(req, res, next) {
  try {
    const decision = String(req.body?.decision || '').trim().toUpperCase();
    const reason = String(req.body?.reason || '').trim();
    if (!['APPROVED', 'REJECTED'].includes(decision)) {
      return res.status(400).json({ success: false, message: 'decision must be APPROVED or REJECTED' });
    }
    if (decision === 'REJECTED' && !reason) {
      return res.status(400).json({ success: false, message: 'Rejection reason is required.' });
    }

    const batch = await Batch.findById(req.params.id);
    if (!batch) {
      return res.status(404).json({ success: false, message: 'Batch not found.' });
    }
    if (batch.approvalStatus !== 'PENDING') {
      return res.status(409).json({ success: false, message: `Batch is already ${batch.approvalStatus.toLowerCase()}.` });
    }
    if (batch.createdBy && String(batch.createdBy) === String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'The batch creator cannot approve or reject this batch.' });
    }

    batch.approvalStatus = decision;
    batch.status = decision === 'APPROVED' ? 'UPCOMING' : 'REJECTED';
    batch.approvedBy = req.user.id;
    batch.approvedAt = new Date();
    batch.rejectionReason = decision === 'REJECTED' ? reason : '';
    await batch.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: decision === 'APPROVED' ? 'BATCH_APPROVED' : 'BATCH_REJECTED',
      targetCollection: 'batches',
      targetId: batch._id,
      details: { decision, reason: batch.rejectionReason },
    });

    return res.status(200).json({
      success: true,
      message: decision === 'APPROVED' ? 'Batch approved successfully.' : 'Batch rejected.',
      batch,
    });
  } catch (err) {
    return next(err);
  }
}
export async function updateBatch(req, res, next) {
  try {
    const payload = { ...req.body };
    if (payload.startDate) payload.startDate = new Date(payload.startDate);
    if (payload.endDate) payload.endDate = new Date(payload.endDate);

    const batch = await Batch.findByIdAndUpdate(
      req.params.id,
      { $set: payload },
      { returnDocument: 'after', runValidators: true }
    );

    if (!batch) {
      return res.status(404).json({ success: false, message: 'Batch not found' });
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'BATCH_UPDATED',
      targetCollection: 'batches',
      targetId: batch._id,
      details: { updatedFields: Object.keys(req.body) },
    });

    return res.status(200).json({
      success: true,
      message: 'Batch updated successfully',
      batch,
    });
  } catch (err) {
    return next(err);
  }
}

export async function enrollStudentInBatch(req, res, next) {
  try {
    const { otrNumber, studentId } = req.body;
    const batch = await Batch.findById(req.params.id);
    if (!batch) {
      return res.status(404).json({ success: false, message: 'Batch not found' });
    }
    if (batch.approvalStatus === 'PENDING' || batch.status === 'PENDING_APPROVAL') {
      return res.status(409).json({ success: false, message: 'Pending batches cannot accept student enrollments.' });
    }
    if (batch.approvalStatus === 'REJECTED') {
      return res.status(409).json({ success: false, message: 'Rejected batches cannot accept student enrollments.' });
    }

    let otrProfile = null;
    let studentUser = null;

    if (otrNumber) {
      otrProfile = await OTRProfile.findOne({ otrNumber: otrNumber.toUpperCase() });
      if (!otrProfile) {
        return res.status(404).json({ success: false, message: 'OTR profile not found' });
      }
      studentUser = await User.findById(otrProfile.user);
    } else if (studentId) {
      studentUser = await User.findById(studentId);
      if (studentUser?.otrProfile) {
        otrProfile = await OTRProfile.findById(studentUser.otrProfile);
      }
    }

    if (!studentUser || !otrProfile || !studentUser.isActive) {
      return res.status(400).json({
        success: false,
        message: 'Active student user with valid OTR profile is required for enrollment',
      });
    }

    const alreadyEnrolled = batch.students.some(
      (s) => String(s.student) === String(studentUser._id)
    );
    if (alreadyEnrolled) {
      return res.status(409).json({
        success: false,
        message: 'Student is already enrolled in this batch',
      });
    }

    const activeCount = batch.students.filter((s) => s.status === 'ACTIVE').length;
    if (activeCount >= batch.maxCapacity) {
      return res.status(400).json({
        success: false,
        message: 'Batch has reached maximum student capacity',
      });
    }

    batch.students.push({
      student: studentUser._id,
      otrProfile: otrProfile._id,
      enrolledAt: new Date(),
      status: 'ACTIVE',
    });
    await batch.save();

    const { snapshot } = await createEnrollmentFeeSnapshot({
      studentId: studentUser._id,
      courseId: batch.course,
      batchId: batch._id,
    });

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'STUDENT_ENROLLED_BATCH',
      targetCollection: 'batches',
      targetId: batch._id,
      details: {
        batchCode: batch.code,
        otrNumber: otrProfile.otrNumber,
        studentId: String(studentUser._id),
      },
    });

    return res.status(200).json({
      success: true,
      message: `Student ${otrProfile.otrNumber} enrolled in batch ${batch.code}`,
      batchId: batch._id,
      enrolledCount: batch.students.length,
      enrollmentFee: {
        id: snapshot._id,
        enrollmentCode: snapshot.enrollmentCode,
        originalTotalPayable: snapshot.originalTotalPayable,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateEnrollmentStatus(req, res, next) {
  try {
    const { id, studentId } = req.params;
    const { status } = req.body;

    const batch = await Batch.findById(id);
    if (!batch) {
      return res.status(404).json({ success: false, message: 'Batch not found' });
    }

    const entry = batch.students.find((s) => String(s.student) === String(studentId));
    if (!entry) {
      return res.status(404).json({ success: false, message: 'Student enrollment not found in batch' });
    }

    entry.status = status;
    await batch.save();

    if (status === 'DROPPED' || status === 'CANCELLED') {
      await EnrollmentFee.updateOne(
        { student: studentId, course: batch.course, status: 'ACTIVE' },
        { $set: { status: 'CANCELLED' } }
      );
    } else if (status === 'COMPLETED') {
      await EnrollmentFee.updateOne(
        { student: studentId, course: batch.course, status: 'ACTIVE' },
        { $set: { status: 'COMPLETED' } }
      );
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'BATCH_ENROLLMENT_UPDATED',
      targetCollection: 'batches',
      targetId: batch._id,
      details: { studentId, status },
    });

    return res.status(200).json({
      success: true,
      message: 'Enrollment status updated',
      enrollment: entry,
    });
  } catch (err) {
    return next(err);
  }
}

export async function deleteBatch(req, res, next) {
  try {
    const deleted = await Batch.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Batch not found' });
    }
    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'BATCH_DELETED',
      targetCollection: 'batches',
      targetId: deleted._id,
      details: { code: deleted.code },
    });
    return res.status(200).json({
      success: true,
      message: `Batch "${deleted.code}" deleted successfully.`,
    });
  } catch (err) {
    return next(err);
  }
}

export async function bulkEnrollStudents(req, res, next) {
  try {
    const { studentIds } = req.body;
    if (!Array.isArray(studentIds) || studentIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one student to add.' });
    }
    const batch = await Batch.findById(req.params.id);
    if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });

    const existingSet = new Set(batch.students.map((s) => String(s.student)));
    const students = await User.find({ _id: { $in: studentIds }, roleName: 'STUDENT' }).lean();
    let added = 0;
    for (const st of students) {
      if (existingSet.has(String(st._id))) continue;
      batch.students.push({
        student: st._id,
        otrProfile: st.otrProfile || null,
        enrolledAt: new Date(),
        status: 'ACTIVE',
      });
      await createEnrollmentFeeSnapshot({
        studentId: st._id,
        courseId: batch.course,
        batchId: batch._id,
      });
      existingSet.add(String(st._id));
      added += 1;
    }
    await batch.save();
    return res.status(200).json({
      success: true,
      message: `${added} student(s) added to batch ${batch.code}.`,
      enrolledCount: batch.students.length,
    });
  } catch (err) {
    return next(err);
  }
}

export async function bulkRemoveStudents(req, res, next) {
  try {
    const { studentIds } = req.body;
    if (!Array.isArray(studentIds) || studentIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one student to remove.' });
    }
    const batch = await Batch.findById(req.params.id);
    if (!batch) return res.status(404).json({ success: false, message: 'Batch not found' });

    const removeSet = new Set(studentIds.map((id) => String(id)));
    const before = batch.students.length;
    batch.students = batch.students.filter((s) => !removeSet.has(String(s.student)));
    const removed = before - batch.students.length;
    await batch.save();
    return res.status(200).json({
      success: true,
      message: `${removed} student(s) removed from batch ${batch.code}.`,
      enrolledCount: batch.students.length,
    });
  } catch (err) {
    return next(err);
  }
}
