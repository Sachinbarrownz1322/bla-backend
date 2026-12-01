import { z } from 'zod';
import { Attendance } from '../models/Attendance.js';
import { Batch } from '../models/Batch.js';
import { logAudit } from '../utils/auditLogger.js';

export const markAttendanceSchema = z.object({
  batchId: z.string().trim().min(24),
  date: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Valid date is required'),
  sessionKey: z.string().trim().min(1).max(30).toUpperCase().default('DEFAULT'),
  records: z
    .array(
      z.object({
        studentId: z.string().trim().min(24),
        status: z.enum(['PRESENT', 'ABSENT', 'LATE', 'EXCUSED']),
        remarks: z.string().trim().max(200).optional().default(''),
      })
    )
    .min(1, 'At least one student record is required'),
});

function normalizeDate(dateStr) {
  const d = new Date(dateStr);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function isTrainerAssigned(batch, userId) {
  if (String(batch.trainer) === String(userId)) return true;
  return (batch.coTrainers || []).some((id) => String(id) === String(userId));
}

export async function markAttendance(req, res, next) {
  try {
    const { batchId, date, sessionKey, records } = req.body;
    const batch = await Batch.findById(batchId);
    if (!batch) {
      return res.status(404).json({ success: false, message: 'Batch not found' });
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const endStr = batch.endDate ? new Date(batch.endDate).toISOString().slice(0, 10) : null;
    if (batch.isActive === false || (endStr && todayStr > endStr)) {
      return res.status(403).json({
        success: false,
        message: 'This batch has ended or is disabled. Attendance cannot be marked.',
      });
    }

    if (req.user.roleName === 'TRAINER' && !isTrainerAssigned(batch, req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: you are not assigned to this batch',
      });
    }

    // Build lookup map of enrolled students to prevent injecting non-batch students
    const enrolledMap = new Map();
    for (const entry of batch.students) {
      enrolledMap.set(String(entry.student), entry.otrProfile);
    }

    const mappedRecords = [];
    for (const rec of records) {
      const otrProfile = enrolledMap.get(String(rec.studentId));
      if (!otrProfile) {
        return res.status(400).json({
          success: false,
          message: `Student ${rec.studentId} is not enrolled in this batch`,
        });
      }
      mappedRecords.push({
        student: rec.studentId,
        otrProfile,
        status: rec.status,
        remarks: rec.remarks || '',
      });
    }

    const normalizedDate = normalizeDate(date);
    let attendance = await Attendance.findOne({
      batch: batch._id,
      date: normalizedDate,
      sessionKey,
    });

    if (attendance) {
      attendance.records = mappedRecords;
      attendance.updatedBy = req.user.id;
      await attendance.save();
    } else {
      attendance = await Attendance.create({
        batch: batch._id,
        course: batch.course,
        trainer: batch.trainer,
        date: normalizedDate,
        sessionKey,
        records: mappedRecords,
        createdBy: req.user.id,
        updatedBy: req.user.id,
      });
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'ATTENDANCE_MARKED',
      targetCollection: 'attendances',
      targetId: attendance._id,
      details: {
        batchCode: batch.code,
        date: normalizedDate.toISOString().slice(0, 10),
        sessionKey,
        count: mappedRecords.length,
      },
    });

    return res.status(200).json({
      success: true,
      message: `Attendance saved for ${batch.code} (${sessionKey})`,
      attendance,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getBatchAttendance(req, res, next) {
  try {
    const batch = await Batch.findById(req.params.batchId).lean();
    if (!batch) {
      return res.status(404).json({ success: false, message: 'Batch not found' });
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const endStr = batch.endDate ? new Date(batch.endDate).toISOString().slice(0, 10) : null;
    if (batch.isActive === false || (endStr && todayStr > endStr)) {
      return res.status(403).json({
        success: false,
        message: 'This batch has ended or is disabled. Attendance cannot be marked.',
      });
    }

    if (req.user.roleName === 'TRAINER' && !isTrainerAssigned(batch, req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: you are not assigned to this batch',
      });
    }

    const sessions = await Attendance.find({ batch: batch._id })
      .populate('records.student', 'name email')
      .populate('records.otrProfile', 'otrNumber fullName')
      .sort({ date: -1, sessionKey: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: sessions.length,
      sessions,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getMyAttendance(req, res, next) {
  try {
    const sessions = await Attendance.find({ 'records.student': req.user.id })
      .populate('batch', 'code name')
      .populate('course', 'code title')
      .sort({ date: -1 })
      .lean();

    const history = sessions.map((s) => {
      const rec = s.records.find((r) => String(r.student) === String(req.user.id));
      return {
        _id: s._id,
        date: s.date,
        sessionKey: s.sessionKey,
        batch: s.batch,
        course: s.course,
        status: rec?.status || 'ABSENT',
        remarks: rec?.remarks || '',
      };
    });

    const present = history.filter((h) => h.status === 'PRESENT' || h.status === 'LATE').length;
    const percentage = history.length > 0 ? Math.round((present / history.length) * 100) : 0;

    return res.status(200).json({
      success: true,
      summary: { totalSessions: history.length, presentCount: present, percentage },
      history,
    });
  } catch (err) {
    return next(err);
  }
}
