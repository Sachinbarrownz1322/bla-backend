import { z } from 'zod';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { logAudit } from '../utils/auditLogger.js';

export const broadcastSchema = z.object({
  targetRole: z.enum(['ALL', 'STUDENT', 'TRAINER', 'ADMIN']).default('ALL'),
  title: z.string().trim().min(3, 'Title is required').max(140),
  message: z.string().trim().min(3, 'Message is required').max(1000),
  type: z
    .enum(['INFO', 'ENROLLMENT', 'ATTENDANCE', 'ASSESSMENT', 'RESULT', 'CERTIFICATE', 'SYSTEM'])
    .default('INFO'),
  link: z.string().trim().max(200).optional().default(''),
});

export async function listMyNotifications(req, res, next) {
  try {
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ recipient: req.user.id })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
      Notification.countDocuments({ recipient: req.user.id, isRead: false }),
    ]);

    return res.status(200).json({
      success: true,
      unreadCount,
      notifications,
    });
  } catch (err) {
    return next(err);
  }
}

export async function markNotificationRead(req, res, next) {
  try {
    const notif = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user.id },
      { $set: { isRead: true, readAt: new Date() } },
      { returnDocument: 'after' }
    );

    if (!notif) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }

    return res.status(200).json({ success: true, notification: notif });
  } catch (err) {
    return next(err);
  }
}

export async function markAllNotificationsRead(req, res, next) {
  try {
    await Notification.updateMany(
      { recipient: req.user.id, isRead: false },
      { $set: { isRead: true, readAt: new Date() } }
    );

    return res.status(200).json({
      success: true,
      message: 'All notifications marked as read',
    });
  } catch (err) {
    return next(err);
  }
}

export async function broadcastNotification(req, res, next) {
  try {
    const { targetRole, title, message, type, link } = req.body;

    const userFilter = { isActive: true };
    if (targetRole !== 'ALL') {
      userFilter.roleName = targetRole;
    }

    const recipients = await User.find(userFilter).select('_id roleName').lean();
    if (recipients.length === 0) {
      return res.status(404).json({ success: false, message: 'No active users found for target role' });
    }

    const docs = recipients.map((u) => ({
      recipient: u._id,
      targetRole: targetRole === 'ALL' ? null : targetRole,
      title,
      message,
      type,
      link: link || '',
    }));

    await Notification.insertMany(docs);

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'NOTIFICATION_BROADCAST',
      targetCollection: 'notifications',
      details: { targetRole, recipientCount: docs.length, title },
    });

    return res.status(201).json({
      success: true,
      message: `Notification sent to ${docs.length} user(s)`,
      count: docs.length,
    });
  } catch (err) {
    return next(err);
  }
}
