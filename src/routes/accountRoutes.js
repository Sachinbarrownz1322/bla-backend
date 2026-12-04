import { Router } from 'express';
import {
  getAccountProfile,
  updateAccountProfile,
  updateAccountProfileSchema,
  updateProfilePhoto,
} from '../controllers/accountController.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { handleProfilePhotoUpload } from '../middleware/uploadProfilePhoto.js';

const router = Router();

router.use(authenticate);
router.get('/profile', getAccountProfile);
router.patch('/profile', validateBody(updateAccountProfileSchema), updateAccountProfile);
router.post('/profile/photo', handleProfilePhotoUpload, updateProfilePhoto);

export default router;
