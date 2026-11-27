import { Router } from 'express';
import {
  listMyNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  broadcastNotification,
  broadcastSchema,
} from '../controllers/notificationController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

const router = Router();

router.use(authenticate);

router.get('/', listMyNotifications);
router.patch('/read-all', markAllNotificationsRead);
router.patch('/:id/read', markNotificationRead);
router.post(
  '/broadcast',
  authorizeRoles('ADMIN', 'SUPER_ADMIN'),
  validateBody(broadcastSchema),
  broadcastNotification
);

export default router;
