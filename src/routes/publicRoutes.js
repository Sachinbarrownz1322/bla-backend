import { Router } from 'express';
import { Webinar } from '../models/Webinar.js';
import { User } from '../models/User.js';
import { OTRProfile } from '../models/OTRProfile.js';
import { EnrollmentFee } from '../models/EnrollmentFee.js';
import { verifyStudentPublic } from '../controllers/otrController.js';
import { listPublicCourses } from '../controllers/courseController.js';
import { verifyCertificatePublic } from '../controllers/certificateController.js';
import {
  submitPublicInquiry,
  createInquirySchema,
} from '../controllers/inquiryController.js';
import {
  getPublicReviews,
  submitPublicReview,
  submitPublicReviewSchema,
} from '../controllers/reviewController.js';
import { otpRateLimiter, createRateLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import {
  getPublicCmsBootstrap,
  getPublicCmsCourses,
  getPublicCmsCourseBySlug,
  getPublicCareersJobs,
  getPublicCareersJobBySlug,
  submitJobApplication,
  handleErpJobWebhook,
  getPublicGallery,
  getPublicMous,
  getPublicPlacements,
  getPublicTeam,
  getPublicTestimonials,
  getPublicPageSeo,
} from '../controllers/cmsController.js';

const router = Router();

const reviewRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxAttempts: 5,
  message: 'Too many review submissions from this IP. Please try again in 15 minutes.',
});

router.get('/verify-student/:otrNumber', verifyStudentPublic);
router.post('/fee-status', otpRateLimiter, async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim();
    const identifier = String(req.body?.identifier || '').trim();
    if (!name || !identifier) {
      return res.status(400).json({ success: false, message: 'Name and Mobile / Email / OTR Number are required.' });
    }

    const idLower = identifier.toLowerCase();
    const idUpper = identifier.toUpperCase();
    const digits = identifier.replace(/\D/g, '');

    let otr = await OTRProfile.findOne({
      $or: [
        { otrNumber: idUpper },
        { email: idLower },
        ...(digits.length >= 10 ? [{ mobile: { $regex: `${digits.slice(-10)}$` } }] : []),
      ],
    }).lean();

    let user = null;
    if (otr?.user) {
      user = await User.findById(otr.user).select('name email phone').lean();
    } else {
      user = await User.findOne({
        roleName: 'STUDENT',
        $or: [
          { email: idLower },
          ...(digits.length >= 10 ? [{ phone: { $regex: `${digits.slice(-10)}$` } }] : []),
        ],
      }).select('name email phone').lean();
      if (user) {
        otr = await OTRProfile.findOne({ user: user._id }).lean();
      }
    }

    const candidateName = String(otr?.fullName || user?.name || '').trim().toLowerCase();
    if (!candidateName || (!candidateName.includes(name.toLowerCase()) && !name.toLowerCase().includes(candidateName))) {
      return res.status(404).json({ success: false, message: 'No matching student record found. Please check your Name and Mobile / Email / OTR Number.' });
    }

    const studentId = otr?.user || user?._id;
    const enrollments = studentId
      ? await EnrollmentFee.find({ student: studentId, status: { $ne: 'CANCELLED' } })
          .select('enrollmentCode courseTitle netPayable totalPaid outstandingBalance status')
          .sort({ createdAt: -1 })
          .lean()
      : [];

    return res.status(200).json({
      success: true,
      feeStatus: {
        studentName: otr?.fullName || user?.name || name,
        otrNumber: otr?.otrNumber || 'Pending',
        registrationFeePaid: Boolean(otr?.registrationFeePaid),
        registrationFeeAmount: Number(otr?.registrationFeeAmount || 500),
        enrollments: enrollments.map((e) => ({
          enrollmentCode: e.enrollmentCode || '',
          courseTitle: e.courseTitle || 'Course Enrollment',
          netPayable: Number(e.netPayable || 0),
          totalPaid: Number(e.totalPaid || 0),
          outstandingBalance: Number(e.outstandingBalance || 0),
          status: e.status || 'ACTIVE',
        })),
      },
    });
  } catch (err) {
    return next(err);
  }
});
router.get('/verify-certificate/:certificateId', verifyCertificatePublic);
router.get('/courses', listPublicCourses);
router.get('/webinars', async (_req, res, next) => {
  try {
    const webinars = await Webinar.find({ isActive: true, status: { $ne: 'cancelled' } })
      .select('-createdBy -__v')
      .sort({ date: 1 })
      .limit(12)
      .lean();
    return res.status(200).json({ success: true, webinars });
  } catch (err) {
    return next(err);
  }
});
router.post('/inquiries', otpRateLimiter, validateBody(createInquirySchema), submitPublicInquiry);
router.get('/reviews', getPublicReviews);
router.post('/reviews', reviewRateLimiter, validateBody(submitPublicReviewSchema), submitPublicReview);

// Public Published Website CMS Endpoints
router.get('/cms/bootstrap', getPublicCmsBootstrap);
router.get('/cms/courses', getPublicCmsCourses);
router.get('/cms/courses/:slug', getPublicCmsCourseBySlug);
router.get('/careers/jobs', getPublicCareersJobs);
router.get('/careers/jobs/:slug', getPublicCareersJobBySlug);
router.post('/careers/apply', submitJobApplication);
router.post('/careers/erp-webhook', handleErpJobWebhook);
router.get('/cms/gallery', getPublicGallery);
router.get('/cms/mous', getPublicMous);
router.get('/cms/placements', getPublicPlacements);
router.get('/cms/team', getPublicTeam);
router.get('/cms/testimonials', getPublicTestimonials);
router.get('/cms/seo', getPublicPageSeo);

export default router;
