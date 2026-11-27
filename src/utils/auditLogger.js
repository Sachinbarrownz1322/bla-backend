import { AuditLog } from '../models/AuditLog.js';

export async function logAudit({
  req = null,
  actor = null,
  actorEmail = 'system',
  role = 'SYSTEM',
  action,
  targetCollection = '',
  targetId = '',
  details = {},
}) {
  try {
    const ipAddress =
      req?.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ||
      req?.ip ||
      req?.socket?.remoteAddress ||
      '';
    const userAgent = req?.headers?.['user-agent'] || '';

    await AuditLog.create({
      actor: actor || null,
      actorEmail,
      role,
      action,
      targetCollection,
      targetId: targetId ? String(targetId) : '',
      ipAddress,
      userAgent,
      details,
    });
  } catch (err) {
    // Audit logging must not crash the primary request
    console.error('AuditLog write failed:', err.message);
  }
}
