import { Batch } from '../models/Batch.js';
import { Assessment } from '../models/Assessment.js';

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
