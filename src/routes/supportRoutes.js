import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';
import {
  listSupportTickets,
  createSupportTicket,
  getSupportTicketById,
  assignSupportTicket,
  updateSupportTicketStatus,
  addSupportTicketMessage,
  reopenSupportTicket,
} from '../controllers/supportController.js';

const router = Router();
router.use(authenticate);

router.get('/', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'STUDENT'), listSupportTickets);
router.post('/', authorizeRoles('STUDENT'), createSupportTicket);
router.get('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'STUDENT'), getSupportTicketById);
router.patch('/:id/assign', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), assignSupportTicket);
router.patch('/:id/status', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), updateSupportTicketStatus);
router.post('/:id/messages', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'STUDENT'), addSupportTicketMessage);
router.patch('/:id/reopen', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'STUDENT'), reopenSupportTicket);

export default router;
