import { Router } from 'express';
import {
  listMedia,
  uploadMedia,
  replaceMedia,
  updateMediaMeta,
  deleteMedia,
  uploadMediaSchema,
  updateMediaMetaSchema,
} from '../controllers/cmsMediaController.js';
import {
  getCmsOverview,
  getSiteSettings,
  updateSiteSettings,
  listCmsItems,
  createCmsItem,
  updateCmsItem,
  togglePublishCmsItem,
  softDeleteCmsItem,
  restoreCmsItem,
  listCmsAuditLogs,
} from '../controllers/cmsController.js';
import {
  listAdminReviews,
  moderateAdminReview,
  deleteAdminReview,
  moderateReviewSchema,
} from '../controllers/reviewController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

const router = Router();

// Strictly SUPER_ADMIN and ADMIN only — Trainers and Students receive 403
router.use(authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN'));

router.get('/overview', getCmsOverview);
router.get('/audit-logs', authorizeRoles('SUPER_ADMIN'), listCmsAuditLogs);

// Global Website Settings
router.get('/settings', getSiteSettings);
router.patch('/settings', updateSiteSettings);

// Centralized Media Library
router.get('/media', listMedia);
router.post('/media/upload', validateBody(uploadMediaSchema), uploadMedia);
router.put('/media/:id/replace', validateBody(uploadMediaSchema), replaceMedia);
router.patch('/media/:id', validateBody(updateMediaMetaSchema), updateMediaMeta);
router.delete('/media/:id', deleteMedia);

// Student Reviews Moderation (synced with Testimonials module)
router.get('/reviews/moderation', listAdminReviews);
router.patch('/reviews/:id/moderate', validateBody(moderateReviewSchema), moderateAdminReview);
router.delete('/reviews/:id', deleteAdminReview);

// Generic Module CRUD (hero, cards, gallery-categories, gallery, mous, placements, team, testimonials, announcements, seo)
router.get('/:module', listCmsItems);
router.post('/:module', createCmsItem);
router.patch('/:module/:id', updateCmsItem);
router.patch('/:module/:id/publish', togglePublishCmsItem);
router.delete('/:module/:id', softDeleteCmsItem);
router.post('/:module/:id/restore', authorizeRoles('SUPER_ADMIN'), restoreCmsItem);

export default router;
