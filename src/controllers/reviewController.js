import mongoose from 'mongoose';
import { z } from 'zod';
import { CmsTestimonial } from '../models/CmsModels.js';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import { logAudit } from '../utils/auditLogger.js';

export const submitPublicReviewSchema = z.object({
  studentName: z.string().trim().min(2, 'Please enter your full name.').max(120),
  email: z
    .string()
    .trim()
    .max(180)
    .optional()
    .default('')
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Please provide a valid email address.'),
  courseName: z.string().trim().max(160).optional().default(''),
  companyOrCollege: z.string().trim().max(160).optional().default(''),
  rating: z.coerce.number().int().min(1).max(5),
  review: z.string().trim().min(10, 'Please share at least 10 characters in your review.').max(1200),
  website: z.string().optional().default(''), // silent anti-bot honeypot
});

export const moderateReviewSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'TOGGLE_MAP', 'EDIT']),
  studentName: z.string().trim().min(2).max(120).optional(),
  companyOrCollege: z.string().trim().max(160).optional(),
  showOnCampusMap: z.boolean().optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  review: z.string().trim().min(5).max(1200).optional(),
  courseName: z.string().trim().max(160).optional(),
});

function computeReviewStats(items = []) {
  const breakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let sum = 0;
  for (const item of items) {
    const r = Math.min(5, Math.max(1, Math.round(Number(item.rating || 5))));
    breakdown[r] += 1;
    sum += r;
  }
  const totalReviews = items.length;
  const averageRating = totalReviews > 0 ? Number((sum / totalReviews).toFixed(1)) : 0;
  return { totalReviews, averageRating, breakdown };
}

/**
 * Public: Get approved & published reviews with aggregate rating stats.
 */
export async function getPublicReviews(req, res, next) {
  try {
    const mapOnly = req.query.mapOnly === 'true';
    const filter = {
      status: 'PUBLISHED',
      isActive: true,
      isDeleted: false,
      $or: [
        { moderationStatus: 'APPROVED' },
        { moderationStatus: { $exists: false } },
        { moderationStatus: null },
      ],
      ...(mapOnly ? { showOnCampusMap: { $ne: false } } : {}),
    };

    const reviews = await CmsTestimonial.find(filter)
      .populate('photo', 'url')
      .sort({ reviewDate: -1, createdAt: -1 })
      .lean();

    const normalized = reviews.map((item) => ({
      _id: item._id,
      studentName: item.studentName,
      courseName: item.courseName || 'IT Training Student',
      companyOrCollege: item.companyOrCollege || '',
      rating: item.rating || 5,
      review: item.review,
      photoUrl: item.photo?.url || item.photoUrl || '',
      showOnCampusMap: item.showOnCampusMap !== false,
      reviewDate: item.reviewDate || item.createdAt,
      source: item.source || 'ADMIN_CMS',
    }));

    return res.status(200).json({
      success: true,
      reviews: normalized,
      stats: computeReviewStats(normalized),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Public: Submit a new student review & rating (starts as PENDING until Admin approves).
 */
export async function submitPublicReview(req, res, next) {
  try {
    const { studentName, email, courseName, companyOrCollege, rating, review, website } = req.body;

    // Silent honeypot check
    if (website && website.trim()) {
      return res.status(400).json({ success: false, message: 'Invalid review submission detected.' });
    }

    // Basic spam URL check
    if (/(https?:\/\/|www\.)/i.test(review)) {
      return res.status(400).json({
        success: false,
        message: 'Links or URLs are not allowed inside student reviews.',
      });
    }

    const cleanEmail = email ? email.toLowerCase().trim() : '';
    const escapedName = studentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const duplicateLookback = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const dupQuery = {
      isDeleted: false,
      createdAt: { $gte: duplicateLookback },
      review,
      $or: [
        { studentName: { $regex: `^${escapedName}$`, $options: 'i' } },
        ...(cleanEmail ? [{ email: cleanEmail }] : []),
      ],
    };
    const existingDup = await CmsTestimonial.findOne(dupQuery).select('_id').lean();
    if (existingDup) {
      return res.status(409).json({
        success: false,
        message: 'You have already submitted this review. It is awaiting or completed moderation.',
      });
    }

    const created = await CmsTestimonial.create({
      studentName,
      email: cleanEmail,
      courseName: courseName || 'BLA Training Cohort',
      companyOrCollege: companyOrCollege || '',
      rating,
      review,
      reviewDate: new Date(),
      source: 'WEBSITE_REVIEW',
      moderationStatus: 'PENDING',
      showOnCampusMap: true,
      status: 'DRAFT',
      isActive: true,
      isDeleted: false,
    });

    try {
      const admins = await User.find({
        roleName: { $in: ['SUPER_ADMIN', 'ADMIN'] },
        isActive: true,
      })
        .select('_id')
        .lean();

      if (admins.length > 0) {
        await Notification.insertMany(
          admins.map((admin) => ({
            recipient: admin._id,
            targetRole: 'ADMIN',
            title: `New ${rating}★ Review Submitted`,
            message: `${studentName} submitted a review for "${courseName || 'BLA'}". Approve in Reviews & Ratings to publish live.`,
            type: 'INFO',
            link: '/admin/reviews',
          }))
        );
      }
    } catch {
      // Non-blocking notification
    }

    await logAudit({
      req,
      actorEmail: email || studentName,
      role: 'PUBLIC',
      action: 'REVIEW_SUBMITTED',
      targetCollection: 'cms_testimonials',
      targetId: created._id,
      details: { rating, courseName, source: 'WEBSITE_REVIEW' },
    });

    return res.status(201).json({
      success: true,
      message:
        'Thank you! Your review has been submitted for Admin approval and will go live once approved.',
      reviewId: created._id,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Admin: List all reviews with moderation summary counts.
 */
export async function listAdminReviews(req, res, next) {
  try {
    const { moderationStatus, search } = req.query;
    const filter = { isDeleted: false };

    if (moderationStatus && moderationStatus !== 'ALL') {
      const normalizedStatus = String(moderationStatus).toUpperCase();
      if (normalizedStatus === 'APPROVED') {
        filter.$or = [
          { moderationStatus: 'APPROVED' },
          { moderationStatus: { $exists: false }, status: 'PUBLISHED' },
        ];
      } else if (normalizedStatus === 'PENDING') {
        filter.$or = [
          { moderationStatus: 'PENDING' },
          { moderationStatus: { $exists: false }, status: { $ne: 'PUBLISHED' } },
        ];
      } else {
        filter.moderationStatus = normalizedStatus;
      }
    }

    if (search && String(search).trim()) {
      const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$and = [
        ...(filter.$and || []),
        {
          $or: [
            { studentName: regex },
            { courseName: regex },
            { companyOrCollege: regex },
            { review: regex },
            { email: regex },
          ],
        },
      ];
    }

    const [reviews, allNonDeleted] = await Promise.all([
      CmsTestimonial.find(filter)
        .populate('photo', 'url')
        .populate('reviewedBy', 'name roleName')
        .sort({ createdAt: -1 })
        .lean(),
      CmsTestimonial.find({ isDeleted: false }).select('moderationStatus status rating showOnCampusMap').lean(),
    ]);

    let pending = 0;
    let approved = 0;
    let rejected = 0;
    let mapVisible = 0;
    const approvedItems = [];

    for (const item of allNonDeleted) {
      const mod = item.moderationStatus || (item.status === 'PUBLISHED' ? 'APPROVED' : 'PENDING');
      if (mod === 'PENDING') pending += 1;
      else if (mod === 'REJECTED') rejected += 1;
      else {
        approved += 1;
        approvedItems.push(item);
        if (item.status === 'PUBLISHED' && item.showOnCampusMap !== false) mapVisible += 1;
      }
    }

    const stats = computeReviewStats(approvedItems);

    return res.status(200).json({
      success: true,
      reviews: reviews.map((item) => ({
        ...item,
        photoUrl: item.photo?.url || item.photoUrl || '',
        moderationStatus: item.moderationStatus || (item.status === 'PUBLISHED' ? 'APPROVED' : 'PENDING'),
      })),
      summary: {
        total: allNonDeleted.length,
        PENDING: pending,
        APPROVED: approved,
        REJECTED: rejected,
        mapVisible,
        averageRating: stats.averageRating,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Admin: Approve, Reject, or Toggle Campus Map visibility for a review.
 */
export async function moderateAdminReview(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid review ID.' });
    }

    const doc = await CmsTestimonial.findOne({ _id: id, isDeleted: false });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    const { action, studentName, companyOrCollege, showOnCampusMap, rating, review, courseName } = req.body;

    if (studentName !== undefined) doc.studentName = studentName;
    if (companyOrCollege !== undefined) doc.companyOrCollege = companyOrCollege;
    if (rating !== undefined) doc.rating = rating;
    if (review !== undefined) doc.review = review;
    if (courseName !== undefined) doc.courseName = courseName;

    if (action === 'APPROVE') {
      doc.moderationStatus = 'APPROVED';
      doc.status = 'PUBLISHED';
      doc.isActive = true;
      doc.publishedAt = new Date();
      if (showOnCampusMap !== undefined) doc.showOnCampusMap = showOnCampusMap;
      doc.reviewedBy = req.user.id;
      doc.reviewedAt = new Date();
    } else if (action === 'REJECT') {
      doc.moderationStatus = 'REJECTED';
      doc.status = 'DRAFT';
      doc.reviewedBy = req.user.id;
      doc.reviewedAt = new Date();
    } else if (action === 'TOGGLE_MAP') {
      doc.showOnCampusMap = showOnCampusMap !== undefined ? showOnCampusMap : !(doc.showOnCampusMap !== false);
    } else if (action === 'EDIT') {
      if (showOnCampusMap !== undefined) doc.showOnCampusMap = showOnCampusMap;
    }

    doc.updatedBy = req.user.id;
    await doc.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: `REVIEW_${action}`,
      targetCollection: 'cms_testimonials',
      targetId: doc._id,
      details: {
        studentName: doc.studentName,
        moderationStatus: doc.moderationStatus,
        showOnCampusMap: doc.showOnCampusMap,
      },
    });

    return res.status(200).json({
      success: true,
      message:
        action === 'APPROVE'
          ? 'Review approved & published live to website!'
          : action === 'REJECT'
          ? 'Review rejected and hidden from website.'
          : action === 'EDIT'
          ? 'Review details updated successfully.'
          : `Campus map visibility ${doc.showOnCampusMap ? 'enabled' : 'disabled'}.`,
      review: doc,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Admin: Soft-delete a review.
 */
export async function deleteAdminReview(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid review ID.' });
    }

    const doc = await CmsTestimonial.findOne({ _id: id, isDeleted: false });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    doc.isDeleted = true;
    doc.deletedAt = new Date();
    doc.status = 'DRAFT';
    doc.updatedBy = req.user.id;
    await doc.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'REVIEW_DELETED',
      targetCollection: 'cms_testimonials',
      targetId: doc._id,
    });

    return res.status(200).json({ success: true, message: 'Review removed.' });
  } catch (err) {
    return next(err);
  }
}
