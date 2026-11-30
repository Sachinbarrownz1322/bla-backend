import { Course } from '../models/Course.js';
import { Batch } from '../models/Batch.js';
import { logAudit } from '../utils/auditLogger.js';

export async function listPublicCourses(req, res, next) {
  try {
    const filter = { isActive: true };
    if (req.query.category) {
      filter.category = String(req.query.category);
    }

    const courses = await Course.find(filter)
      .select('code title slug category durationWeeks fee syllabusUrl description')
      .sort({ category: 1, title: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: courses.length,
      courses,
    });
  } catch (err) {
    return next(err);
  }
}

export async function listCourses(req, res, next) {
  try {
    const filter = {};
    if (req.query.category) filter.category = String(req.query.category);
    if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';

    const courses = await Course.find(filter).sort({ createdAt: -1 }).lean();
    return res.status(200).json({
      success: true,
      count: courses.length,
      courses,
    });
  } catch (err) {
    return next(err);
  }
}

export async function createCourse(req, res, next) {
  try {
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const rawCode = String(req.body.code || '').trim().toUpperCase();
    const code =
      rawCode ||
      `BLA-${slug.replace(/[^a-z0-9]/g, '').slice(0, 6).toUpperCase()}-${Date.now().toString().slice(-4)}`;

    const existing = await Course.findOne({ $or: [{ code }, { slug }] }).lean();
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'A course with this code or slug already exists',
      });
    }

    const course = await Course.create({ ...req.body, code, slug });

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'COURSE_CREATED',
      targetCollection: 'courses',
      targetId: course._id,
      details: { code: course.code, title: course.title },
    });

    return res.status(201).json({
      success: true,
      message: 'Course created successfully',
      course,
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateCourse(req, res, next) {
  try {
    const course = await Course.findByIdAndUpdate(
      req.params.id,
      { $set: req.body },
      { returnDocument: 'after', runValidators: true }
    );

    if (!course) {
      return res.status(404).json({
        success: false,
        message: 'Course not found',
      });
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'COURSE_UPDATED',
      targetCollection: 'courses',
      targetId: course._id,
      details: { updatedFields: Object.keys(req.body) },
    });

    return res.status(200).json({
      success: true,
      message: 'Course updated successfully',
      course,
    });
  } catch (err) {
    return next(err);
  }
}

export async function deleteCourse(req, res, next) {
  try {
    const deleted = await Course.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Course not found' });
    }
    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'COURSE_DELETED',
      targetCollection: 'courses',
      targetId: deleted._id,
    });
    return res.status(200).json({
      success: true,
      message: `Course "${deleted.title}" deleted successfully.`,
    });
  } catch (err) {
    return next(err);
  }
}
