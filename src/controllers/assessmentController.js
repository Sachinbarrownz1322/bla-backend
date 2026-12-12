import mongoose from 'mongoose';
import crypto from 'crypto';
import { Assessment } from '../models/Assessment.js';
import { Question } from '../models/Question.js';
import { Certificate } from '../models/Certificate.js';
import { TestSubmission } from '../models/TestSubmission.js';
import { PublicAssessmentAttempt } from '../models/PublicAssessmentAttempt.js';
import { Batch } from '../models/Batch.js';
import { Course } from '../models/Course.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { logAudit } from '../utils/auditLogger.js';

function isTrainerAssignedToBatch(batch, userId) {
  if (!batch) return false;
  if (String(batch.trainer) === String(userId)) return true;
  return (batch.coTrainers || []).some((id) => String(id) === String(userId));
}

async function canTrainerManageAssessment(userId, assessment) {
  if (String(assessment.createdBy) === String(userId)) return true;
  if (assessment.batch) {
    const batch = await Batch.findById(assessment.batch).lean();
    if (isTrainerAssignedToBatch(batch, userId)) return true;
  }
  const courseBatch = await Batch.findOne({
    course: assessment.course,
    $or: [{ trainer: userId }, { coTrainers: userId }],
  }).lean();
  return Boolean(courseBatch);
}

async function finalizeAndGradeSubmission(submission, assessment, autoSubmitted = false, session = null) {
  const qQuery = Question.find({ assessment: assessment._id }).select('+correctOption');
  if (session) qQuery.session(session);
  const questions = await qQuery.lean();
  const questionMap = new Map(questions.map((q) => [String(q._id), q]));

  const answerMap = new Map();
  for (const ans of submission.answers || []) {
    answerMap.set(String(ans.question), ans);
  }

  let attemptedCount = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let scoreObtained = 0;
  let maxPossibleMarks = 0;

  const gradedAnswers = [];

  for (const q of questions) {
    maxPossibleMarks += Number(q.marks || 0);
    const existing = answerMap.get(String(q._id));
    const selectedOption = existing?.selectedOption || null;
    const timeSpentSeconds = existing?.timeSpentSeconds || 0;

    let isCorrect = false;
    let marksAwarded = 0;

    if (selectedOption) {
      attemptedCount += 1;
      if (selectedOption === q.correctOption) {
        isCorrect = true;
        correctCount += 1;
        marksAwarded = Number(q.marks || 0);
        scoreObtained += marksAwarded;
      } else {
        wrongCount += 1;
        if (assessment.negativeMarking?.isAllowed && assessment.negativeMarking?.penalty > 0) {
          marksAwarded = -Number(assessment.negativeMarking.penalty);
          scoreObtained += marksAwarded;
        }
      }
    }

    gradedAnswers.push({
      question: q._id,
      selectedOption,
      isCorrect,
      marksAwarded,
      timeSpentSeconds,
    });
  }

  scoreObtained = Math.max(0, Number(scoreObtained.toFixed(2)));
  const denominator = assessment.totalMarks > 0 ? assessment.totalMarks : maxPossibleMarks || 1;
  const percentage = Number(Math.min(100, (scoreObtained / denominator) * 100).toFixed(2));
  const isPassed = percentage >= Number(assessment.passingPercentage || 0);

  submission.answers = gradedAnswers;
  submission.totalQuestions = questions.length;
  submission.attemptedCount = attemptedCount;
  submission.correctCount = correctCount;
  submission.wrongCount = wrongCount;
  submission.scoreObtained = scoreObtained;
  submission.percentage = percentage;
  submission.isPassed = isPassed;
  submission.submittedAt = new Date();
  submission.status = autoSubmitted ? 'AUTO_SUBMITTED' : 'SUBMITTED';

  await submission.save(session ? { session } : undefined);
  return submission;
}

function getRemainingSeconds(submission, assessment) {
  const durationMs = Number(assessment.durationMinutes || 60) * 60 * 1000;
  const elapsedMs = Date.now() - new Date(submission.startedAt).getTime();
  return Math.max(0, Math.floor((durationMs - elapsedMs) / 1000));
}

function isAssessmentWindowClosed(assessment, now = new Date()) {
  if (assessment.endTime && now > new Date(assessment.endTime)) return true;
  return false;
}

function hashShareToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function validateOptionalShareToken(req, assessment) {
  const token = String(req.query.shareToken || req.headers['x-assessment-share-token'] || '').trim();
  if (!token) return null;
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
    return { status: 404, body: { success: false, message: 'Invalid assessment link' } };
  }

  const validAssessment = await Assessment.findOne({
    _id: assessment._id,
    shareTokenHash: hashShareToken(token),
    shareTokenActive: true,
  }).select('_id').lean();

  if (!validAssessment) {
    return { status: 404, body: { success: false, message: 'This assessment link is invalid or has been revoked' } };
  }
  return null;
}

export async function getAssessmentByShareToken(req, res, next) {
  try {
    const token = String(req.params.token || '').trim();
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
      return res.status(404).json({ success: false, message: 'Invalid assessment link' });
    }

    const assessment = await Assessment.findOne({
      shareTokenHash: hashShareToken(token),
      shareTokenActive: true,
    })
      .select('+shareTokenHash')
      .populate('course', 'title code')
      .populate('batch', 'name code')
      .lean();

    if (!assessment) {
      return res.status(404).json({ success: false, message: 'This assessment link is invalid or has been revoked' });
    }

    if (!assessment.isEnabled) {
      return res.status(410).json({ success: false, code: 'ASSESSMENT_DISABLED', message: 'This assessment is temporarily unavailable' });
    }

    const questions = await Question.find({ assessment: assessment._id })
      .select('questionText codeSnippet options marks difficulty order')
      .sort({ order: 1, createdAt: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      assessment: {
        _id: assessment._id,
        title: assessment.title,
        code: assessment.code,
        description: assessment.description,
        durationMinutes: assessment.durationMinutes,
        totalMarks: assessment.totalMarks,
        passingPercentage: assessment.passingPercentage,
        instructions: assessment.instructions,
        startTime: assessment.startTime,
        endTime: assessment.endTime,
        status: assessment.status,
        course: assessment.course,
        batch: assessment.batch,
      },
      questions,
    });
  } catch (err) {
    return next(err);
  }
}

export async function listAssessments(req, res, next) {
  try {
    const { courseId, batchId, status } = req.query;
    const filter = {};
    if (courseId) filter.course = courseId;
    if (batchId) filter.batch = batchId;
    if (status) filter.status = String(status).toUpperCase();

    if (req.user.roleName === 'TRAINER') {
      filter.isEnabled = { $ne: false };
      const trainerBatches = await Batch.find({
        $or: [{ trainer: req.user.id }, { coTrainers: req.user.id }],
      })
        .select('_id course')
        .lean();
      const batchIds = trainerBatches.map((b) => b._id);
      const courseIds = trainerBatches.map((b) => b.course);
      filter.$or = [
        { createdBy: req.user.id },
        { batch: { $in: batchIds } },
        { course: { $in: courseIds }, batch: null },
      ];
    } else if (req.user.roleName === 'STUDENT') {
      const studentBatches = await Batch.find({ 'students.student': req.user.id })
        .select('_id course')
        .lean();
      const batchIds = studentBatches.map((b) => b._id);
      const courseIds = studentBatches.map((b) => b.course);

      filter.status = { $in: ['SCHEDULED', 'LIVE', 'COMPLETED'] };
      filter.$or = [
        { batch: { $in: batchIds } },
        { batch: null, course: { $in: courseIds } },
      ];
    }

    const assessments = await Assessment.find(filter)
      .populate('course', 'title code')
      .populate('batch', 'name code')
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 })
      .lean();

    const assessmentIds = assessments.map((a) => a._id);
    const questionCounts = await Question.aggregate([
      { $match: { assessment: { $in: assessmentIds } } },
      { $group: { _id: '$assessment', count: { $sum: 1 } } },
    ]);
    const countMap = new Map(questionCounts.map((c) => [String(c._id), c.count]));

    let submissionMap = new Map();
    if (req.user.roleName === 'STUDENT') {
      const subs = await TestSubmission.find({
        student: req.user.id,
        assessment: { $in: assessmentIds },
      })
        .select('assessment status scoreObtained percentage isPassed submittedAt startedAt')
        .lean();
      submissionMap = new Map(subs.map((s) => [String(s.assessment), s]));
    }

    const enriched = assessments.map((a) => ({
      ...a,
      questionCount: countMap.get(String(a._id)) || 0,
      mySubmission: req.user.roleName === 'STUDENT' ? submissionMap.get(String(a._id)) || null : undefined,
    }));

    return res.status(200).json({ success: true, assessments: enriched });
  } catch (err) {
    return next(err);
  }
}

export async function generateAssessmentShareLink(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    const token = crypto.randomBytes(32).toString('base64url');
    assessment.shareTokenHash = hashShareToken(token);
    assessment.shareTokenActive = true;
    assessment.shareTokenCreatedAt = new Date();
    await assessment.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'ASSESSMENT_SHARE_LINK_GENERATED',
      targetCollection: 'assessments',
      targetId: assessment._id,
      details: { code: assessment.code, tokenRegenerated: true },
    });

    return res.status(200).json({
      success: true,
      message: 'Secure share link generated',
      token,
    });
  } catch (err) {
    return next(err);
  }
}

export async function revokeAssessmentShareLink(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    assessment.shareTokenActive = false;
    await assessment.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'ASSESSMENT_SHARE_LINK_REVOKED',
      targetCollection: 'assessments',
      targetId: assessment._id,
      details: { code: assessment.code },
    });

    return res.status(200).json({ success: true, message: 'Share link revoked' });
  } catch (err) {
    return next(err);
  }
}

export async function setAssessmentAvailability(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    assessment.isEnabled = req.body.isEnabled;
    await assessment.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: assessment.isEnabled ? 'ASSESSMENT_ENABLED' : 'ASSESSMENT_DISABLED',
      targetCollection: 'assessments',
      targetId: assessment._id,
      details: { code: assessment.code, isEnabled: assessment.isEnabled },
    });

    return res.status(200).json({
      success: true,
      message: assessment.isEnabled ? 'Assessment enabled' : 'Assessment disabled',
      isEnabled: assessment.isEnabled,
    });
  } catch (err) {
    return next(err);
  }
}

export async function createAssessment(req, res, next) {
  try {
    const {
      title,
      code,
      courseId,
      courseName,
      batchId,
      batchName,
      description,
      durationMinutes,
      totalMarks,
      passingPercentage,
      negativeMarking,
      instructions,
      startTime,
      endTime,
      status,
      certificateConfig,
    } = req.body;

    let course = null;
    if (courseId) {
      course = await Course.findById(courseId).lean();
      if (!course) {
        return res.status(404).json({ success: false, message: 'Course not found' });
      }
    }

    if (batchId) {
      const batch = await Batch.findById(batchId).lean();
      if (!batch) {
        return res.status(404).json({ success: false, message: 'Batch not found' });
      }
      if (String(batch.course) !== String(courseId)) {
        return res.status(400).json({ success: false, message: 'Batch does not belong to selected course' });
      }
      if (req.user.roleName === 'TRAINER' && !isTrainerAssignedToBatch(batch, req.user.id)) {
        return res.status(403).json({ success: false, message: 'You are not assigned to this batch' });
      }
    } else if (req.user.roleName === 'TRAINER') {
      const assigned = await Batch.findOne({
        course: courseId,
        $or: [{ trainer: req.user.id }, { coTrainers: req.user.id }],
      }).lean();
      if (!assigned) {
        return res.status(403).json({ success: false, message: 'You are not assigned to any batch in this course' });
      }
    }

    const existingCode = await Assessment.findOne({ code: code.toUpperCase() }).lean();
    if (existingCode) {
      return res.status(409).json({ success: false, message: 'Assessment code already exists' });
    }

    if (status === 'LIVE') {
      return res.status(400).json({
        success: false,
        message: 'Assessment must be created as DRAFT or SCHEDULED and published after questions are added',
      });
    }

    if (startTime && endTime && new Date(startTime) > new Date(endTime)) {
      return res.status(400).json({ success: false, message: 'Assessment start time must be before end time' });
    }

    const assessment = await Assessment.create({
      title,
      code,
      course: courseId || null,
      courseName: courseName || course?.title || '',
      batch: batchId || null,
      batchName: batchName || '',
      description,
      durationMinutes,
      totalMarks,
      passingPercentage,
      negativeMarking,
      instructions,
      startTime: startTime ? new Date(startTime) : null,
      endTime: endTime ? new Date(endTime) : null,
      status,
      createdBy: req.user.id,
      certificateConfig: certificateConfig || undefined,
    });

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'ASSESSMENT_CREATED',
      targetCollection: 'assessments',
      targetId: assessment._id,
      details: { code: assessment.code, course: course?.code || courseName || '', status: assessment.status },
    });

    return res.status(201).json({
      success: true,
      message: 'Assessment created successfully',
      assessment,
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateAssessment(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    if (assessment.isEnabled === false && req.user.roleName === 'TRAINER') {
      return res.status(403).json({ success: false, message: 'This assessment is disabled and unavailable to trainers' });
    }

    if (req.user.roleName === 'TRAINER' && !(await canTrainerManageAssessment(req.user.id, assessment))) {
      return res.status(403).json({ success: false, message: 'Access denied to this assessment' });
    }

    const updatableFields = [
      'title',
      'description',
      'durationMinutes',
      'totalMarks',
      'passingPercentage',
      'negativeMarking',
      'instructions',
      'status',
      'certificateConfig',
    ];
    for (const field of updatableFields) {
      if (req.body[field] !== undefined) {
        assessment[field] = req.body[field];
      }
    }
    if (req.body.batchId !== undefined) {
      if (req.body.batchId) {
        const batch = await Batch.findById(req.body.batchId).lean();
        if (!batch) {
          return res.status(404).json({ success: false, message: 'Batch not found' });
        }
        if (assessment.course && String(batch.course) !== String(assessment.course)) {
          return res.status(400).json({ success: false, message: 'Batch does not belong to this assessment course' });
        }
        if (req.user.roleName === 'TRAINER' && !isTrainerAssignedToBatch(batch, req.user.id)) {
          return res.status(403).json({ success: false, message: 'You are not assigned to this batch' });
        }
      }
      assessment.batch = req.body.batchId;
    }
    if (req.body.startTime !== undefined) {
      assessment.startTime = req.body.startTime ? new Date(req.body.startTime) : null;
    }
    if (req.body.endTime !== undefined) {
      assessment.endTime = req.body.endTime ? new Date(req.body.endTime) : null;
    }

    if (assessment.startTime && assessment.endTime && assessment.startTime > assessment.endTime) {
      return res.status(400).json({ success: false, message: 'Assessment start time must be before end time' });
    }

    if (assessment.status === 'LIVE') {
      const questionCount = await Question.countDocuments({ assessment: assessment._id });
      if (questionCount === 0) {
        return res.status(400).json({ success: false, message: 'Add at least one question before publishing' });
      }
    }

    await assessment.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'ASSESSMENT_UPDATED',
      targetCollection: 'assessments',
      targetId: assessment._id,
      details: { code: assessment.code, status: assessment.status },
    });

    return res.status(200).json({
      success: true,
      message: 'Assessment updated',
      assessment,
    });
  } catch (err) {
    return next(err);
  }
}

export async function deleteAssessment(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    if (assessment.isEnabled === false && req.user.roleName === 'TRAINER') {
      return res.status(403).json({ success: false, message: 'This assessment is disabled and unavailable to trainers' });
    }

    if (req.user.roleName === 'TRAINER' && !(await canTrainerManageAssessment(req.user.id, assessment))) {
      return res.status(403).json({ success: false, message: 'Access denied to this assessment' });
    }

    const submissionCount = await TestSubmission.countDocuments({ assessment: assessment._id });
    if (submissionCount > 0) {
      return res.status(409).json({
        success: false,
        message: 'Cannot delete an assessment after student attempts have started',
      });
    }

    await Question.deleteMany({ assessment: assessment._id });
    const deleted = await Assessment.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }
    return res.status(200).json({
      success: true,
      message: `Assessment "${deleted.title}" deleted successfully.`,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getAssessmentDetails(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id)
      .populate('course', 'title code')
      .populate('batch', 'name code')
      .populate('createdBy', 'name email')
      .lean();

    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    let studentSubmission = null;
    if (req.user.roleName === 'STUDENT') {
      studentSubmission = await TestSubmission.findOne({
        assessment: assessment._id,
        student: req.user.id,
      })
        .select('status startedAt submittedAt scoreObtained percentage isPassed totalQuestions attemptedCount correctCount wrongCount')
        .lean();
    }

    if (assessment.isEnabled === false) {
      if (req.user.roleName === 'STUDENT' && studentSubmission?.status !== 'IN_PROGRESS') {
        return res.status(410).json({ success: false, code: 'ASSESSMENT_DISABLED', message: 'This assessment is temporarily unavailable' });
      }
      if (req.user.roleName === 'TRAINER') {
        return res.status(403).json({ success: false, message: 'This assessment is disabled and unavailable to trainers' });
      }
    }

    if (req.user.roleName === 'TRAINER' && !(await canTrainerManageAssessment(req.user.id, assessment))) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    if (req.user.roleName === 'STUDENT') {
      const questionCount = await Question.countDocuments({ assessment: assessment._id });
      return res.status(200).json({
        success: true,
        assessment: { ...assessment, questionCount },
        submission: studentSubmission,
      });
    }

    const questions = await Question.find({ assessment: assessment._id })
      .select('+correctOption +explanation')
      .sort({ order: 1, createdAt: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      assessment,
      questions,
    });
  } catch (err) {
    return next(err);
  }
}

export async function addQuestions(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    if (assessment.isEnabled === false && req.user.roleName === 'TRAINER') {
      return res.status(403).json({ success: false, message: 'This assessment is disabled and unavailable to trainers' });
    }

    if (req.user.roleName === 'TRAINER' && !(await canTrainerManageAssessment(req.user.id, assessment))) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const submissionCount = await TestSubmission.countDocuments({ assessment: assessment._id });
    if (submissionCount > 0) {
      return res.status(409).json({
        success: false,
        message: 'Cannot add questions after student attempts have started',
      });
    }

    const existingCount = await Question.countDocuments({ assessment: assessment._id });
    const docs = req.body.questions.map((q, idx) => ({
      assessment: assessment._id,
      questionText: q.questionText,
      codeSnippet: q.codeSnippet || '',
      options: q.options,
      correctOption: q.correctOption,
      marks: q.marks,
      explanation: q.explanation || '',
      difficulty: q.difficulty || 'MEDIUM',
      order: q.order || existingCount + idx + 1,
    }));

    const created = await Question.insertMany(docs);

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'QUESTIONS_ADDED',
      targetCollection: 'questions',
      targetId: assessment._id,
      details: { code: assessment.code, addedCount: created.length },
    });

    return res.status(201).json({
      success: true,
      message: `${created.length} question(s) added`,
      questions: created,
    });
  } catch (err) {
    return next(err);
  }
}

export async function deleteQuestion(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    if (assessment.isEnabled === false && req.user.roleName === 'TRAINER') {
      return res.status(403).json({ success: false, message: 'This assessment is disabled and unavailable to trainers' });
    }

    if (req.user.roleName === 'TRAINER' && !(await canTrainerManageAssessment(req.user.id, assessment))) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const submissionCount = await TestSubmission.countDocuments({ assessment: assessment._id });
    if (submissionCount > 0) {
      return res.status(409).json({
        success: false,
        message: 'Cannot delete questions after students have started the assessment',
      });
    }

    const deleted = await Question.findOneAndDelete({
      _id: req.params.questionId,
      assessment: assessment._id,
    });

    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    return res.status(200).json({ success: true, message: 'Question deleted' });
  } catch (err) {
    return next(err);
  }
}

export async function updateQuestion(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id);
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    if (assessment.isEnabled === false && req.user.roleName === 'TRAINER') {
      return res.status(403).json({ success: false, message: 'This assessment is disabled and unavailable to trainers' });
    }

    if (req.user.roleName === 'TRAINER' && !(await canTrainerManageAssessment(req.user.id, assessment))) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const submissionCount = await TestSubmission.countDocuments({ assessment: assessment._id });
    if (submissionCount > 0) {
      return res.status(409).json({
        success: false,
        message: 'Cannot edit questions after student attempts have started',
      });
    }

    if (req.body.options) {
      const keys = req.body.options.map((option) => option.optionKey);
      if (new Set(keys).size !== keys.length) {
        return res.status(400).json({ success: false, message: 'Option keys must be unique' });
      }
    }

    const question = await Question.findOneAndUpdate(
      { _id: req.params.questionId, assessment: assessment._id },
      { $set: req.body },
      { new: true, runValidators: true }
    ).select('+correctOption +explanation');

    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'QUESTION_UPDATED',
      targetCollection: 'questions',
      targetId: question._id,
      details: { assessmentId: assessment._id, assessmentCode: assessment.code },
    });

    return res.status(200).json({ success: true, message: 'Question updated', question });
  } catch (err) {
    return next(err);
  }
}

export async function startAssessmentByShareToken(req, res, next) {
  try {
    const token = String(req.params.token || '').trim();
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
      return res.status(404).json({ success: false, message: 'Invalid assessment link' });
    }

    const assessment = await Assessment.findOne({
      shareTokenHash: hashShareToken(token),
      shareTokenActive: true,
    }).select('_id isEnabled').lean();

    if (!assessment) {
      return res.status(404).json({ success: false, message: 'This assessment link is invalid or has been revoked' });
    }
    req.params.id = String(assessment._id);
    return startAssessment(req, res, next);
  } catch (err) {
    return next(err);
  }
}

export async function startAssessment(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id)
      .populate('course', 'title code')
      .populate('batch', 'name code');

    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    // Verify student enrollment
    const enrollmentQuery = assessment.batch
      ? {
          _id: assessment.batch._id,
          students: {
            $elemMatch: { student: req.user.id, status: 'ACTIVE' },
          },
        }
      : assessment.course
        ? {
            course: assessment.course._id,
            students: {
              $elemMatch: { student: req.user.id, status: 'ACTIVE' },
            },
          }
        : null;

    const enrolledBatch = enrollmentQuery ? await Batch.findOne(enrollmentQuery).lean() : null;
    if (!enrolledBatch && req.user.roleName === 'STUDENT') {
      return res.status(403).json({
        success: false,
        message: 'You are not enrolled in the batch/course for this assessment',
      });
    }

    let submission = await TestSubmission.findOne({
      assessment: assessment._id,
      student: req.user.id,
    });

    if (assessment.isEnabled === false && !submission) {
      return res.status(410).json({
        success: false,
        code: 'ASSESSMENT_DISABLED',
        message: 'This assessment is disabled and new attempts cannot be started',
      });
    }

    if (assessment.status !== 'LIVE') {
      return res.status(400).json({
        success: false,
        message: `Assessment is currently ${assessment.status} and cannot be started`,
      });
    }

    const now = new Date();
    if (assessment.startTime && now < new Date(assessment.startTime)) {
      return res.status(400).json({ success: false, message: 'Assessment window has not started yet' });
    }
    if (assessment.endTime && now > new Date(assessment.endTime)) {
      return res.status(400).json({ success: false, message: 'Assessment window has closed' });
    }

    const otr = await OTRProfile.findOne({ user: req.user.id }).lean();
    if (!otr) {
      return res.status(400).json({ success: false, message: 'OTR profile is required to take assessments' });
    }

    const questions = await Question.find({ assessment: assessment._id })
      .select('questionText codeSnippet options marks difficulty order')
      .sort({ order: 1, createdAt: 1 })
      .lean();

    if (questions.length === 0) {
      return res.status(400).json({ success: false, message: 'Assessment has no questions yet' });
    }

    if (submission) {
      if (submission.status !== 'IN_PROGRESS') {
        return res.status(409).json({
          success: false,
          message: 'Assessment already submitted',
          submission: {
            status: submission.status,
            scoreObtained: submission.scoreObtained,
            percentage: submission.percentage,
            isPassed: submission.isPassed,
            submittedAt: submission.submittedAt,
          },
        });
      }

      const remaining = getRemainingSeconds(submission, assessment);
      if (remaining <= 0) {
        await finalizeAndGradeSubmission(submission, assessment, true);
        return res.status(409).json({
          success: false,
          message: 'Time expired. Assessment has been auto-submitted.',
          submission: {
            status: submission.status,
            scoreObtained: submission.scoreObtained,
            percentage: submission.percentage,
            isPassed: submission.isPassed,
            submittedAt: submission.submittedAt,
          },
        });
      }

      return res.status(200).json({
        success: true,
        resumed: true,
        remainingSeconds: remaining,
        assessment,
        questions,
        submission: {
          _id: submission._id,
          startedAt: submission.startedAt,
          status: submission.status,
          answers: submission.answers,
          proctoringFlags: submission.proctoringFlags,
        },
      });
    }

    try {
      submission = await TestSubmission.create({
        assessment: assessment._id,
        student: req.user.id,
        otrProfile: otr._id,
        startedAt: new Date(),
        totalQuestions: questions.length,
        answers: [],
        status: 'IN_PROGRESS',
      });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      submission = await TestSubmission.findOne({
        assessment: assessment._id,
        student: req.user.id,
      });
      if (!submission) throw err;
      if (submission.status !== 'IN_PROGRESS') {
        return res.status(409).json({
          success: false,
          message: 'Assessment already submitted',
          submission: {
            status: submission.status,
            scoreObtained: submission.scoreObtained,
            percentage: submission.percentage,
            isPassed: submission.isPassed,
            submittedAt: submission.submittedAt,
          },
        });
      }
      const remaining = getRemainingSeconds(submission, assessment);
      if (remaining <= 0) {
        await finalizeAndGradeSubmission(submission, assessment, true);
        return res.status(409).json({
          success: false,
          message: 'Time expired. Assessment has been auto-submitted.',
          submission: {
            status: submission.status,
            scoreObtained: submission.scoreObtained,
            percentage: submission.percentage,
            isPassed: submission.isPassed,
            submittedAt: submission.submittedAt,
          },
        });
      }
      return res.status(200).json({
        success: true,
        resumed: true,
        remainingSeconds: remaining,
        assessment,
        questions,
        submission: {
          _id: submission._id,
          startedAt: submission.startedAt,
          status: submission.status,
          answers: submission.answers,
          proctoringFlags: submission.proctoringFlags,
        },
      });
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'ASSESSMENT_STARTED',
      targetCollection: 'test_submissions',
      targetId: submission._id,
      details: { assessmentCode: assessment.code, otrNumber: otr.otrNumber },
    });

    return res.status(201).json({
      success: true,
      resumed: false,
      remainingSeconds: getRemainingSeconds(submission, assessment),
      assessment,
      questions,
      submission: {
        _id: submission._id,
        startedAt: submission.startedAt,
        status: submission.status,
        answers: [],
        proctoringFlags: submission.proctoringFlags,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function saveAnswer(req, res, next) {
  try {
    const { questionId, selectedOption, timeSpentSeconds } = req.body;
    const assessment = await Assessment.findById(req.params.id).lean();
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    const shareTokenError = await validateOptionalShareToken(req, assessment);
    if (shareTokenError) return res.status(shareTokenError.status).json(shareTokenError.body);

    if (assessment.status !== 'LIVE') {
      return res.status(400).json({ success: false, message: `Assessment is currently ${assessment.status}` });
    }

    const now = new Date();
    if (assessment.startTime && now < new Date(assessment.startTime)) {
      return res.status(400).json({ success: false, message: 'Assessment window has not started yet' });
    }
    if (isAssessmentWindowClosed(assessment)) {
      return res.status(400).json({ success: false, message: 'Assessment window has closed' });
    }

    const submission = await TestSubmission.findOne({
      assessment: assessment._id,
      student: req.user.id,
    });

    if (!submission || submission.status !== 'IN_PROGRESS') {
      return res.status(400).json({ success: false, message: 'No active in-progress submission found' });
    }

    if (getRemainingSeconds(submission, assessment) <= 0) {
      await finalizeAndGradeSubmission(submission, assessment, true);
      return res.status(409).json({
        success: false,
        message: 'Time expired. Assessment auto-submitted.',
        autoSubmitted: true,
      });
    }

    const question = await Question.exists({ _id: questionId, assessment: assessment._id });
    if (!question) {
      return res.status(400).json({ success: false, message: 'Question does not belong to this assessment' });
    }

    const idx = submission.answers.findIndex((a) => String(a.question) === String(questionId));
    if (idx >= 0) {
      submission.answers[idx].selectedOption = selectedOption;
      submission.answers[idx].timeSpentSeconds = timeSpentSeconds;
    } else {
      submission.answers.push({
        question: questionId,
        selectedOption,
        timeSpentSeconds,
      });
    }

    await submission.save();
    return res.status(200).json({
      success: true,
      remainingSeconds: getRemainingSeconds(submission, assessment),
    });
  } catch (err) {
    return next(err);
  }
}

export async function logProctorEvent(req, res, next) {
  try {
    const { type } = req.body;
    const assessment = await Assessment.findById(req.params.id).select('isEnabled status startTime endTime').lean();
    if (assessment) {
      const shareTokenError = await validateOptionalShareToken(req, assessment);
      if (shareTokenError) return res.status(shareTokenError.status).json(shareTokenError.body);
    }
    if (assessment?.status !== 'LIVE') {
      return res.status(400).json({ success: false, message: `Assessment is currently ${assessment?.status || 'unavailable'}` });
    }
    const now = new Date();
    if (assessment?.startTime && now < new Date(assessment.startTime)) {
      return res.status(400).json({ success: false, message: 'Assessment window has not started yet' });
    }
    if (assessment && isAssessmentWindowClosed(assessment)) {
      return res.status(400).json({ success: false, message: 'Assessment window has closed' });
    }
    const submission = await TestSubmission.findOne({
      assessment: req.params.id,
      student: req.user.id,
      status: 'IN_PROGRESS',
    });

    if (!submission) {
      return res.status(404).json({ success: false, message: 'Active submission not found' });
    }

    if (type === 'TAB_SWITCH') {
      submission.proctoringFlags.tabSwitchCount += 1;
    } else if (type === 'FULLSCREEN_EXIT') {
      submission.proctoringFlags.fullScreenExits += 1;
    }

    await submission.save();
    return res.status(200).json({
      success: true,
      proctoringFlags: submission.proctoringFlags,
    });
  } catch (err) {
    return next(err);
  }
}

export async function submitAssessment(req, res, next) {
  const session = await mongoose.startSession();
  try {
    const assessment = await Assessment.findById(req.params.id).lean();
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    const shareTokenError = await validateOptionalShareToken(req, assessment);
    if (shareTokenError) return res.status(shareTokenError.status).json(shareTokenError.body);

    if (assessment.status !== 'LIVE') {
      return res.status(400).json({ success: false, message: `Assessment is currently ${assessment.status}` });
    }
    const now = new Date();
    if (assessment.startTime && now < new Date(assessment.startTime)) {
      return res.status(400).json({ success: false, message: 'Assessment window has not started yet' });
    }

    let finalSubmission = null;
    let alreadySubmitted = false;

    await session.withTransaction(async () => {
      const liveAssessment = await Assessment.findById(req.params.id).session(session);
      if (!liveAssessment) {
        const err = new Error('Assessment not found');
        err.status = 404;
        throw err;
      }
      if (liveAssessment.status !== 'LIVE') {
        const err = new Error(`Assessment is currently ${liveAssessment.status}`);
        err.statusCode = 400;
        throw err;
      }
      if (liveAssessment.startTime && new Date() < new Date(liveAssessment.startTime)) {
        const err = new Error('Assessment window has not started yet');
        err.statusCode = 400;
        throw err;
      }
      if (isAssessmentWindowClosed(liveAssessment)) {
        const err = new Error('Assessment window has closed');
        err.statusCode = 400;
        throw err;
      }
      const submission = await TestSubmission.findOne({
        assessment: assessment._id,
        student: req.user.id,
      }).session(session);

      if (!submission) {
        const err = new Error('Submission not found');
        err.status = 404;
        throw err;
      }

      if (submission.status !== 'IN_PROGRESS') {
        alreadySubmitted = true;
        finalSubmission = submission;
        return;
      }

      const isTimeUp = getRemainingSeconds(submission, assessment) <= 0;
      const isWindowClosed = isAssessmentWindowClosed(assessment);

      // Only merge final payload answers if time has NOT expired
      if (!isTimeUp && !isWindowClosed && Array.isArray(req.body.answers)) {
        const incomingQuestionIds = req.body.answers.map((answer) => String(answer.questionId));
        const validQuestions = await Question.find({
          _id: { $in: incomingQuestionIds },
          assessment: assessment._id,
        }).select('_id').lean();
        const validQuestionIds = new Set(validQuestions.map((question) => String(question._id)));
        const hasInvalidQuestion = incomingQuestionIds.some((questionId) => !validQuestionIds.has(questionId));
        if (hasInvalidQuestion) {
          const err = new Error('One or more answers reference a question outside this assessment');
          err.statusCode = 400;
          throw err;
        }

        const answerMap = new Map(submission.answers.map((a) => [String(a.question), a]));
        for (const incoming of req.body.answers) {
          answerMap.set(String(incoming.questionId), {
            question: incoming.questionId,
            selectedOption: incoming.selectedOption,
            timeSpentSeconds: incoming.timeSpentSeconds || 0,
          });
        }
        submission.answers = Array.from(answerMap.values());
      }

      finalSubmission = await finalizeAndGradeSubmission(
        submission,
        assessment,
        Boolean(req.body.autoSubmitted || isTimeUp || isWindowClosed),
        session
      );
    });

    const configuredCertificateType = assessment.certificateConfig?.certificateType || 'ASSESSMENT_PARTICIPATION';
    const requiresPassing = ['ACHIEVEMENT', 'MERIT'].includes(configuredCertificateType);
    const shouldAutoIssueCertificate = !requiresPassing || (
      Boolean(finalSubmission?.isPassed)
      && Number(finalSubmission?.percentage || 0) >= Number(assessment.passingPercentage || 0)
    );
    if (assessment.certificateConfig?.enabled && shouldAutoIssueCertificate) {
      const existingCert = await Certificate.findOne({
        user: req.user.id,
        assessment: assessment._id,
        certificateType: configuredCertificateType,
        isDeleted: { $ne: true },
      }).lean();
      if (!existingCert) {
        const certId = `BLA-CERT-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        const issuanceFingerprint = crypto.createHash('sha256').update([
          'AUTO_ASSESSMENT',
          String(req.user.id),
          String(assessment._id),
          configuredCertificateType,
          String(finalSubmission?._id || ''),
        ].join('|')).digest('hex');
        try {
          await Certificate.create({
          certificateId: certId,
          sourceType: 'REGISTERED_STUDENT_CERTIFICATE',
          issuanceFingerprint,
          studentName: req.user.name || 'Student',
          studentEmail: req.user.email || '',
          user: req.user.id,
          course: assessment.course || null,
          courseTitle: assessment.courseName || assessment.title,
          batch: assessment.batch || null,
          assessment: assessment._id,
          submission: finalSubmission?._id || null,
          certificateType: configuredCertificateType,
          issueDate: new Date(),
          gradeOrScore: ['ACHIEVEMENT', 'MERIT'].includes(configuredCertificateType) ? `${finalSubmission?.percentage ?? 0}%` : '',
          eventData: { assessmentName: assessment.title || assessment.courseName || 'Assessment', eventDate: finalSubmission?.submittedAt ? new Date(finalSubmission.submittedAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10), score: ['ACHIEVEMENT', 'MERIT'].includes(configuredCertificateType) ? `${finalSubmission?.percentage ?? 0}%` : '', grade: ['ACHIEVEMENT', 'MERIT'].includes(configuredCertificateType) ? (finalSubmission?.grade || '') : '', achievement: ['ACHIEVEMENT', 'MERIT'].includes(configuredCertificateType) ? 'Assessment achievement' : '' },
          verificationUrl: `${(process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',')[0].trim()}/Home/VerifyCertificate?id=${encodeURIComponent(certId)}`,
          issuedContentSnapshot: { certificateId: certId, studentName: req.user.name || 'Student', courseTitle: '', certificateType: configuredCertificateType, eventData: { assessmentName: assessment.title || assessment.courseName || 'Assessment', eventDate: finalSubmission?.submittedAt ? new Date(finalSubmission.submittedAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10), score: ['ACHIEVEMENT', 'MERIT'].includes(configuredCertificateType) ? `${finalSubmission?.percentage ?? 0}%` : '', grade: ['ACHIEVEMENT', 'MERIT'].includes(configuredCertificateType) ? (finalSubmission?.grade || '') : '', achievement: ['ACHIEVEMENT', 'MERIT'].includes(configuredCertificateType) ? 'Assessment achievement' : '' }, gradeOrScore: ['ACHIEVEMENT', 'MERIT'].includes(configuredCertificateType) ? `${finalSubmission?.percentage ?? 0}%` : '', verificationUrl: `${(process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',')[0].trim()}/Home/VerifyCertificate?id=${encodeURIComponent(certId)}` },
          templateConfig: {
            template: assessment.certificateConfig.template,
            title: assessment.certificateConfig.title,
            statement: assessment.certificateConfig.statement,
            issuingOrganization: assessment.certificateConfig.issuingOrganization,
            authorizedSignatory: assessment.certificateConfig.authorizedSignatory,
          },
        });
        } catch (err) {
          if (err?.code !== 11000) throw err;
        }
      }
    }

    if (alreadySubmitted) {
      return res.status(200).json({
        success: true,
        message: 'Assessment already submitted',
        result: {
          status: finalSubmission.status,
          totalQuestions: finalSubmission.totalQuestions,
          attemptedCount: finalSubmission.attemptedCount,
          correctCount: finalSubmission.correctCount,
          wrongCount: finalSubmission.wrongCount,
          scoreObtained: finalSubmission.scoreObtained,
          percentage: finalSubmission.percentage,
          isPassed: finalSubmission.isPassed,
          submittedAt: finalSubmission.submittedAt,
        },
      });
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'ASSESSMENT_SUBMITTED',
      targetCollection: 'test_submissions',
      targetId: finalSubmission._id,
      details: {
        assessmentCode: assessment.code,
        scoreObtained: finalSubmission.scoreObtained,
        percentage: finalSubmission.percentage,
        isPassed: finalSubmission.isPassed,
      },
    });

    return res.status(200).json({
      success: true,
      message: 'Assessment submitted and graded successfully',
      result: {
        status: finalSubmission.status,
        totalQuestions: finalSubmission.totalQuestions,
        attemptedCount: finalSubmission.attemptedCount,
        correctCount: finalSubmission.correctCount,
        wrongCount: finalSubmission.wrongCount,
        scoreObtained: finalSubmission.scoreObtained,
        percentage: finalSubmission.percentage,
        isPassed: finalSubmission.isPassed,
        submittedAt: finalSubmission.submittedAt,
      },
    });
  } catch (err) {
    if (err.status === 404) {
      return res.status(404).json({ success: false, message: err.message });
    }
    if (err.statusCode === 410) {
      return res.status(410).json({
        success: false,
        code: err.code || 'ASSESSMENT_DISABLED',
        message: err.message,
      });
    }
    if (err.statusCode) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    return next(err);
  } finally {
    await session.endSession();
  }
}

export async function getAssessmentSubmissions(req, res, next) {
  try {
    const assessment = await Assessment.findById(req.params.id).lean();
    if (!assessment) {
      return res.status(404).json({ success: false, message: 'Assessment not found' });
    }

    if (assessment.isEnabled === false && req.user.roleName === 'TRAINER') {
      return res.status(403).json({ success: false, message: 'This assessment is disabled and unavailable to trainers' });
    }

    if (req.user.roleName === 'TRAINER' && !(await canTrainerManageAssessment(req.user.id, assessment))) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const [submissions, publicAttempts] = await Promise.all([
      TestSubmission.find({ assessment: assessment._id })
        .populate('student', 'name email phone')
        .populate('otrProfile', 'otrNumber fullName')
        .sort({ submittedAt: -1, createdAt: -1 })
        .lean(),
      PublicAssessmentAttempt.find({ assessment: assessment._id })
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
      accessCode: a.accessCode || '',
      status: 'SUBMITTED',
      scoreObtained: a.score,
      percentage: a.percentage,
      passed: a.passed,
      proctorFlags: Array.isArray(a.proctorFlags) ? a.proctorFlags : [],
      restartCount: Number(a.restartCount || 0),
      submittedAt: a.createdAt,
      createdAt: a.createdAt,
      isPublicAttempt: true,
    }));

    const combinedSubmissions = [...submissions, ...mappedPublic].sort(
      (a, b) => new Date(b.submittedAt || b.createdAt) - new Date(a.submittedAt || a.createdAt)
    );

    return res.status(200).json({
      success: true,
      assessment: {
        _id: assessment._id,
        title: assessment.title,
        code: assessment.code,
        totalMarks: assessment.totalMarks,
        passingPercentage: assessment.passingPercentage,
      },
      submissions: combinedSubmissions,
    });
  } catch (err) {
    return next(err);
  }
}
