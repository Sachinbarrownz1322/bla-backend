import { Router } from 'express';
import { verifyStudentPublic } from '../controllers/otrController.js';
import { listPublicCourses } from '../controllers/courseController.js';
import { verifyCertificatePublic } from '../controllers/certificateController.js';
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

router.get('/verify-student/:otrNumber', verifyStudentPublic);
router.get('/verify-certificate/:certificateId', verifyCertificatePublic);
router.get('/courses', listPublicCourses);

// Public Published Website CMS Endpoints
router.get('/cms/bootstrap', getPublicCmsBootstrap);
router.get('/cms/gallery', getPublicGallery);
router.get('/cms/mous', getPublicMous);
router.get('/cms/placements', getPublicPlacements);
router.get('/cms/team', getPublicTeam);
router.get('/cms/testimonials', getPublicTestimonials);
router.get('/cms/seo', getPublicPageSeo);

export default router;
