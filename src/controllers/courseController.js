import { Course } from '../models/Course.js';
import { Batch } from '../models/Batch.js';
import { CmsPromoCard } from '../models/CmsModels.js';
import { logAudit } from '../utils/auditLogger.js';

async function syncCourseToPromoCard(course) {
  if (!course?._id) return;
  try {
    await CmsPromoCard.findOneAndUpdate(
      { linkedCourse: course._id },
      {
        $set: {
          title: course.title,
          subtitle: `${course.category || 'Live Lab'} • ${course.durationDays ? `${course.durationDays} Days` : 'Admissions Open'}`,
          ctaText: 'Reserve Seat Online →',
          ctaUrl: '/RegisterForEnrollment',
          isPublished: course.isActive !== false,
          linkedCourse: course._id,
        },
      },
      { upsert: true }
    );
  } catch {
    // non-fatal sync
  }
}

export async function listPublicCourses(req, res, next) {
  try {
    const filter = { isActive: true, approvalStatus: { $ne: 'REJECTED' }, $or: [{ approvalStatus: 'APPROVED' }, { approvalStatus: { $exists: false } }] };
    if (req.query.category) {
      filter.category = String(req.query.category);
    }

    const courses = await Course.find(filter)
      .select('code title slug category durationWeeks durationDays fee syllabusUrl description imageUrl')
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

    const requiresAdminApproval = req.user.roleName === 'HR';
    const course = await Course.create({
      ...req.body,
      code,
      slug,
      isActive: requiresAdminApproval ? false : (req.body.isActive !== false),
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
      action: 'COURSE_CREATED',
      targetCollection: 'courses',
      targetId: course._id,
      details: { code: course.code, title: course.title },
    });

    return res.status(201).json({
      success: true,
      message: requiresAdminApproval ? 'Course created and awaiting Admin approval' : 'Course created successfully',
      course,
    });
  } catch (err) {
    return next(err);
  }
}

export async function approveOrRejectCourse(req, res, next) {
  try {
    const decision = String(req.body?.decision || '').trim().toUpperCase();
    const reason = String(req.body?.reason || '').trim();
    if (!['APPROVED', 'REJECTED'].includes(decision)) {
      return res.status(400).json({ success: false, message: 'decision must be APPROVED or REJECTED' });
    }
    if (decision === 'REJECTED' && !reason) {
      return res.status(400).json({ success: false, message: 'Rejection reason is required.' });
    }

    const course = await Course.findById(req.params.id);
    if (!course) {
      return res.status(404).json({ success: false, message: 'Course not found.' });
    }
    if (course.approvalStatus !== 'PENDING') {
      return res.status(409).json({ success: false, message: `Course is already ${course.approvalStatus.toLowerCase()}.` });
    }
    if (course.createdBy && String(course.createdBy) === String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'The course creator cannot approve or reject this course.' });
    }

    course.approvalStatus = decision;
    course.isActive = decision === 'APPROVED';
    course.approvedBy = req.user.id;
    course.approvedAt = new Date();
    course.rejectionReason = decision === 'REJECTED' ? reason : '';
    await course.save();
    await syncCourseToPromoCard(course);

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: decision === 'APPROVED' ? 'COURSE_APPROVED' : 'COURSE_REJECTED',
      targetCollection: 'courses',
      targetId: course._id,
      details: { decision, reason: course.rejectionReason },
    });

    return res.status(200).json({
      success: true,
      message: decision === 'APPROVED' ? 'Course approved successfully.' : 'Course rejected.',
      course,
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateCourse(req, res, next) {
  try {
    if (!/^[a-f\d]{24}$/i.test(String(req.params.id))) {
      return res.status(400).json({ success: false, message: 'Invalid course ID.' });
    }
    const existing = await Course.findById(req.params.id).select('code createdBy durationWeeks durationDays fee discountPercent discountDueDate approvalStatus isActive approvedBy approvedAt rejectionReason').lean();
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Course not found',
      });
    }
    if (req.user?.roleName === 'TRAINER' && existing.createdBy && String(existing.createdBy) !== String(req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: you can only edit courses you created.',
      });
    }

    const allowedFields = [
      'title', 'code', 'slug', 'category', 'durationDays', 'durationWeeks', 'fee',
      'discountPercent', 'discountDueDate', 'startDate', 'endDate',
      'thumbnailUrl', 'description', 'isActive',
    ];
    const updates = {};
    for (const key of allowedFields) {
      if (Object.prototype.hasOwnProperty.call(req.body, key) && req.body[key] !== undefined) {
        updates[key] = req.body[key];
      }
    }

    if (!Object.prototype.hasOwnProperty.call(updates, 'code')) {
      updates.code = existing.code;
    }
    if (!Object.prototype.hasOwnProperty.call(updates, 'durationWeeks')) {
      updates.durationWeeks = existing.durationWeeks;
    }
    if (!Object.prototype.hasOwnProperty.call(updates, 'durationDays')) {
      updates.durationDays = existing.durationDays;
    }
    if (!Object.prototype.hasOwnProperty.call(updates, 'fee')) {
      updates.fee = existing.fee;
    }
    for (const field of ['discountPercent', 'discountDueDate', 'approvalStatus', 'isActive', 'approvedBy', 'approvedAt', 'rejectionReason']) {
      if (!Object.prototype.hasOwnProperty.call(updates, field)) updates[field] = existing[field];
    }
    delete updates.approvalStatus;
    delete updates.approvedBy;
    delete updates.approvedAt;
    delete updates.rejectionReason;

    const courseDoc = await Course.findById(req.params.id).select('+code');
    if (!courseDoc) return res.status(404).json({ success: false, message: 'Course not found' });
    const candidate = courseDoc;
    for (const [key, value] of Object.entries(updates)) candidate.set(key, value);
    candidate.set('code', updates.code || existing.code);
    await candidate.validate();
    const persisted = await Course.collection.findOneAndUpdate(
      { _id: candidate._id },
      { $set: Object.fromEntries(Object.keys(updates).map((key) => [key, candidate.get(key)])) },
      { returnDocument: 'after' }
    );
    const course = persisted.value || persisted;
    if (!course) {
      return res.status(404).json({ success: false, message: 'Course not found' });
    }

    const responseCourse = course;
    await syncCourseToPromoCard(responseCourse);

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
      course: responseCourse,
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
