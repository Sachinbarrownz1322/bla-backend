import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import Batch from '../models/Batch.js';
import EnrollmentFee from '../models/EnrollmentFee.js';
import LearningMaterial from '../models/LearningMaterial.js';
import Assignment from '../models/Assignment.js';
import AssignmentSubmission from '../models/AssignmentSubmission.js';

const LMS_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'lms');
fs.mkdirSync(LMS_UPLOAD_DIR, { recursive: true });

const ALLOWED_EXTS = new Set(['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.zip', '.png', '.jpg', '.jpeg']);
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
  'image/png',
  'image/jpeg',
]);

export const lmsUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, LMS_UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      cb(null, `${Date.now()}_${crypto.randomBytes(8).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTS.has(ext) || !ALLOWED_MIMES.has(file.mimetype)) {
      const err = new Error('Unsupported file type. Allowed: PDF, DOC, DOCX, PPT, PPTX, ZIP, PNG, JPG.');
      err.statusCode = 400;
      return cb(err);
    }
    return cb(null, true);
  },
});

function parseVideoUrl(urlStr) {
  try {
    const u = new URL(String(urlStr || '').trim());
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (host.includes('youtube.com') || host === 'youtu.be') return { url: u.toString(), provider: 'YOUTUBE' };
    if (host.includes('vimeo.com')) return { url: u.toString(), provider: 'VIMEO' };
    return null;
  } catch {
    return null;
  }
}

async function getAuthorizedBatchIds(user) {
  if (['SUPER_ADMIN', 'ADMIN'].includes(user.roleName)) return null;
  if (user.roleName === 'TRAINER') {
    const batches = await Batch.find({
      $or: [{ trainer: user.id }, { coTrainers: user.id }],
    }).select('_id').lean();
    return batches.map((b) => String(b._id));
  }
  if (user.roleName === 'STUDENT') {
    const [batches, enrollments] = await Promise.all([
      Batch.find({ 'students.student': user.id }).select('_id').lean(),
      EnrollmentFee.find({ student: user.id, status: 'ACTIVE', batch: { $ne: null } }).select('batch').lean(),
    ]);
    const ids = new Set([
      ...batches.map((b) => String(b._id)),
      ...enrollments.map((e) => String(e.batch)),
    ]);
    return Array.from(ids);
  }
  return [];
}

async function assertBatchAccess(user, batchId) {
  const allowed = await getAuthorizedBatchIds(user);
  if (allowed === null) return true;
  return allowed.includes(String(batchId));
}

export async function listLearningMaterials(req, res, next) {
  try {
    const filter = {};
    const allowed = await getAuthorizedBatchIds(req.user);
    if (allowed !== null) filter.batch = { $in: allowed };
    if (req.user.roleName === 'STUDENT') filter.status = 'PUBLISHED';
    else if (req.query.status) filter.status = String(req.query.status).toUpperCase();
    if (req.query.courseId) filter.course = req.query.courseId;
    if (req.query.batchId) filter.batch = req.query.batchId;

    const items = await LearningMaterial.find(filter)
      .populate('course', 'title code')
      .populate('batch', 'name code')
      .sort({ createdAt: -1 })
      .lean();
    return res.status(200).json({ success: true, items });
  } catch (err) {
    return next(err);
  }
}

export async function createLearningMaterial(req, res, next) {
  try {
    const { title, description, courseId, batchId, module, lesson, type, videoUrl, status } = req.body;
    if (!title || !courseId || !batchId || !type) {
      return res.status(400).json({ success: false, message: 'title, courseId, batchId, and type are required.' });
    }
    if (!(await assertBatchAccess(req.user, batchId))) {
      return res.status(403).json({ success: false, message: 'Not authorized for this batch.' });
    }
    const normType = String(type).toUpperCase();
    let fileMeta = undefined;
    let parsedVideo = null;
    if (normType === 'FILE') {
      if (!req.file) return res.status(400).json({ success: false, message: 'File upload is required for FILE material.' });
      fileMeta = {
        storageKey: req.file.filename,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size,
      };
    } else if (normType === 'VIDEO') {
      parsedVideo = parseVideoUrl(videoUrl);
      if (!parsedVideo) {
        return res.status(400).json({ success: false, message: 'Only valid HTTPS YouTube or Vimeo URLs are supported.' });
      }
    } else {
      return res.status(400).json({ success: false, message: 'Invalid material type.' });
    }

    const matStatus = ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(status || 'DRAFT').toUpperCase())
      ? String(status || 'DRAFT').toUpperCase()
      : 'DRAFT';

    const doc = await LearningMaterial.create({
      title: String(title).trim(),
      description: String(description || '').trim(),
      course: courseId,
      batch: batchId,
      module: String(module || 'General').trim(),
      lesson: String(lesson || '').trim(),
      type: normType,
      file: fileMeta,
      videoUrl: parsedVideo?.url || null,
      videoProvider: parsedVideo?.provider || null,
      status: matStatus,
      uploadedBy: req.user.id,
      publishedAt: matStatus === 'PUBLISHED' ? new Date() : null,
    });
    return res.status(201).json({ success: true, item: doc });
  } catch (err) {
    return next(err);
  }
}

export async function updateLearningMaterial(req, res, next) {
  try {
    const existing = await LearningMaterial.findById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Material not found.' });
    if (!(await assertBatchAccess(req.user, existing.batch))) {
      return res.status(403).json({ success: false, message: 'Not authorized for this batch.' });
    }
    const { title, description, module, lesson, status } = req.body;
    if (title !== undefined) existing.title = String(title).trim();
    if (description !== undefined) existing.description = String(description).trim();
    if (module !== undefined) existing.module = String(module).trim();
    if (lesson !== undefined) existing.lesson = String(lesson).trim();
    if (status && ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(status).toUpperCase())) {
      existing.status = String(status).toUpperCase();
      if (existing.status === 'PUBLISHED' && !existing.publishedAt) existing.publishedAt = new Date();
    }
    await existing.save();
    return res.status(200).json({ success: true, item: existing });
  } catch (err) {
    return next(err);
  }
}

export async function downloadLearningMaterial(req, res, next) {
  try {
    const mat = await LearningMaterial.findById(req.params.id).lean();
    if (!mat || mat.type !== 'FILE' || !mat.file?.storageKey) {
      return res.status(404).json({ success: false, message: 'File material not found.' });
    }
    if (req.user.roleName === 'STUDENT' && mat.status !== 'PUBLISHED') {
      return res.status(403).json({ success: false, message: 'Material is not published.' });
    }
    if (!(await assertBatchAccess(req.user, mat.batch))) {
      return res.status(403).json({ success: false, message: 'Not authorized to download this material.' });
    }
    const safeKey = path.basename(mat.file.storageKey);
    const fullPath = path.join(LMS_UPLOAD_DIR, safeKey);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ success: false, message: 'Stored file not found on server.' });
    }
    return res.download(fullPath, mat.file.originalName || safeKey);
  } catch (err) {
    return next(err);
  }
}

export async function listAssignments(req, res, next) {
  try {
    const filter = {};
    const allowed = await getAuthorizedBatchIds(req.user);
    if (allowed !== null) filter.batch = { $in: allowed };
    if (req.user.roleName === 'STUDENT') filter.status = { $in: ['PUBLISHED', 'CLOSED'] };
    else if (req.query.status) filter.status = String(req.query.status).toUpperCase();

    const items = await Assignment.find(filter)
      .populate('course', 'title code')
      .populate('batch', 'name code')
      .sort({ dueDate: 1 })
      .lean();
    return res.status(200).json({ success: true, items });
  } catch (err) {
    return next(err);
  }
}

export async function createAssignment(req, res, next) {
  try {
    const { title, instructions, courseId, batchId, module, dueDate, maximumMarks, allowLateSubmission, status } = req.body;
    if (!title || !courseId || !batchId || !dueDate || !maximumMarks) {
      return res.status(400).json({ success: false, message: 'title, courseId, batchId, dueDate, and maximumMarks are required.' });
    }
    if (!(await assertBatchAccess(req.user, batchId))) {
      return res.status(403).json({ success: false, message: 'Not authorized for this batch.' });
    }
    const asStatus = ['DRAFT', 'PUBLISHED', 'CLOSED', 'ARCHIVED'].includes(String(status || 'DRAFT').toUpperCase())
      ? String(status || 'DRAFT').toUpperCase()
      : 'DRAFT';
    const doc = await Assignment.create({
      title: String(title).trim(),
      instructions: String(instructions || '').trim(),
      course: courseId,
      batch: batchId,
      module: String(module || 'General').trim(),
      dueDate: new Date(dueDate),
      maximumMarks: Number(maximumMarks),
      allowLateSubmission: Boolean(allowLateSubmission),
      status: asStatus,
      createdBy: req.user.id,
      publishedAt: asStatus === 'PUBLISHED' ? new Date() : null,
    });
    return res.status(201).json({ success: true, item: doc });
  } catch (err) {
    return next(err);
  }
}

export async function submitAssignment(req, res, next) {
  try {
    const assignment = await Assignment.findById(req.params.id).lean();
    if (!assignment || assignment.status !== 'PUBLISHED') {
      return res.status(400).json({ success: false, message: 'Assignment is not open for submissions.' });
    }
    if (!(await assertBatchAccess(req.user, assignment.batch))) {
      return res.status(403).json({ success: false, message: 'Not authorized for this assignment batch.' });
    }
    const isLate = new Date() > new Date(assignment.dueDate);
    if (isLate && !assignment.allowLateSubmission) {
      return res.status(400).json({ success: false, message: 'Due date has passed and late submissions are not allowed.' });
    }
    const textAnswer = String(req.body?.textAnswer || '').trim();
    const uploadedFiles = req.file
      ? [{ storageKey: req.file.filename, originalName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size }]
      : [];
    if (!textAnswer && uploadedFiles.length === 0) {
      return res.status(400).json({ success: false, message: 'Provide a text answer or file upload.' });
    }
    const prevCount = await AssignmentSubmission.countDocuments({ assignment: assignment._id, student: req.user.id });
    const submission = await AssignmentSubmission.create({
      assignment: assignment._id,
      student: req.user.id,
      textAnswer,
      uploadedFiles,
      submittedAt: new Date(),
      submissionStatus: isLate ? 'LATE' : prevCount > 0 ? 'RESUBMITTED' : 'SUBMITTED',
      attemptNumber: prevCount + 1,
    });
    return res.status(201).json({ success: true, submission });
  } catch (err) {
    return next(err);
  }
}

export async function listAssignmentSubmissions(req, res, next) {
  try {
    const assignment = await Assignment.findById(req.params.id).lean();
    if (!assignment) return res.status(404).json({ success: false, message: 'Assignment not found.' });
    if (!(await assertBatchAccess(req.user, assignment.batch))) {
      return res.status(403).json({ success: false, message: 'Not authorized for this batch.' });
    }
    const items = await AssignmentSubmission.find({ assignment: assignment._id })
      .populate('student', 'name email')
      .sort({ createdAt: -1 })
      .lean();
    return res.status(200).json({ success: true, items });
  } catch (err) {
    return next(err);
  }
}

export async function listMySubmissions(req, res, next) {
  try {
    const items = await AssignmentSubmission.find({ student: req.user.id })
      .populate('assignment', 'title dueDate maximumMarks status')
      .sort({ createdAt: -1 })
      .lean();
    return res.status(200).json({ success: true, items });
  } catch (err) {
    return next(err);
  }
}

export async function evaluateSubmission(req, res, next) {
  try {
    const sub = await AssignmentSubmission.findById(req.params.id).populate('assignment');
    if (!sub) return res.status(404).json({ success: false, message: 'Submission not found.' });
    if (!(await assertBatchAccess(req.user, sub.assignment.batch))) {
      return res.status(403).json({ success: false, message: 'Not authorized to evaluate this submission.' });
    }
    if (typeof req.body?.marksAwarded !== 'number') {
      return res.status(400).json({ success: false, message: `Marks must be a number between 0 and ${sub.assignment.maximumMarks}.` });
    }
    const marks = req.body.marksAwarded;
    if (!Number.isFinite(marks) || marks < 0 || marks > sub.assignment.maximumMarks) {
      return res.status(400).json({ success: false, message: `Marks must be between 0 and ${sub.assignment.maximumMarks}.` });
    }
    const feedback = String(req.body?.trainerFeedback || '').trim();
    const alreadyEvaluated = sub.marksAwarded !== null
      && sub.marksAwarded !== undefined
      && sub.marksAwarded === marks
      && sub.trainerFeedback === feedback
      && String(sub.evaluatedBy || '') === String(req.user.id);
    if (alreadyEvaluated) {
      return res.status(200).json({
        success: true,
        duplicate: true,
        submission: sub,
      });
    }
    sub.marksAwarded = marks;
    sub.trainerFeedback = feedback;
    sub.evaluatedBy = req.user.id;
    sub.evaluatedAt = new Date();
    await sub.save();
    return res.status(200).json({ success: true, submission: sub });
  } catch (err) {
    return next(err);
  }
}
