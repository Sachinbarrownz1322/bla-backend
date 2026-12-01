import { Router } from 'express';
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
router.get('/verify-certificate/:certificateId', verifyCertificatePublic);
router.get('/courses', listPublicCourses);
router.post('/inquiries', otpRateLimiter, validateBody(createInquirySchema), submitPublicInquiry);
router.get('/reviews', getPublicReviews);
router.post('/reviews', reviewRateLimiter, validateBody(submitPublicReviewSchema), submitPublicReview);

// Public Published Website CMS Endpoints
router.get('/cms/bootstrap', getPublicCmsBootstrap);
router.get('/cms/gallery', getPublicGallery);
router.get('/cms/mous', getPublicMous);
router.get('/cms/placements', getPublicPlacements);
router.get('/cms/team', getPublicTeam);
router.get('/cms/testimonials', getPublicTestimonials);
router.get('/cms/seo', getPublicPageSeo);

export default router;
