import mongoose from 'mongoose';
import { z } from 'zod';
import { Inquiry } from '../models/Inquiry.js';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import { logAudit } from '../utils/auditLogger.js';

function normalizeIndianPhone(raw = '') {
  const digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

export const createInquirySchema = z
  .object({
    source: z.enum(['CONTACT_FORM', 'QUICK_CALLBACK', 'NEWSLETTER']).optional().default('CONTACT_FORM'),
    name: z.string().trim().max(120).optional().default(''),
    email: z.string().trim().max(180).optional().default(''),
    phone: z.string().trim().max(25).optional().default(''),
    course: z.string().trim().max(160).optional().default(''),
    subject: z.string().trim().max(200).optional().default(''),
    message: z.string().trim().max(2000).optional().default(''),
  })
  .superRefine((data, ctx) => {
    const cleanPhone = normalizeIndianPhone(data.phone);
    if (data.source === 'CONTACT_FORM' || data.source === 'QUICK_CALLBACK') {
      if (!data.name || data.name.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['name'],
          message: 'Please enter your full name (minimum 2 characters).',
        });
      }
      if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['phone'],
          message: 'Please enter a valid 10-digit Indian mobile number (starting with 6-9).',
        });
      }
    }

    if (data.source === 'CONTACT_FORM' || data.source === 'NEWSLETTER') {
      if (!data.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['email'],
          message: 'Please enter a valid email address.',
        });
      }
    } else if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Please enter a valid email address.',
      });
    }

    if (data.source === 'CONTACT_FORM' && !data.course && !data.subject) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['course'],
        message: 'Please select a course.',
      });
    }
  });

export const updateInquirySchema = z.object({
  status: z.enum(['NEW', 'IN_PROGRESS', 'CONVERTED', 'RESOLVED', 'SPAM']).optional(),
  adminNotes: z.string().trim().max(2000).optional(),
  assignedTo: z.string().trim().nullable().optional(),
  course: z.string().trim().max(160).optional(),
  subject: z.string().trim().max(200).optional(),
});

/**
 * Public endpoint for Contact Us, Quick Call Back, and Footer Newsletter forms.
 */
export async function submitPublicInquiry(req, res, next) {
  try {
    const { source, name, email, phone, course, subject, message } = req.body;
    const cleanPhone = normalizeIndianPhone(phone);
    const cleanEmail = String(email || '').trim().toLowerCase();
    const resolvedCourse = course || subject || '';

    const inquiry = await Inquiry.create({
      source,
      name: name || (source === 'NEWSLETTER' ? 'Newsletter Subscriber' : ''),
      email: cleanEmail,
      phone: cleanPhone,
      course: resolvedCourse,
      subject: subject || resolvedCourse || (source === 'NEWSLETTER' ? 'Newsletter Subscription' : 'Admission Inquiry'),
      message: message || '',
      status: 'NEW',
    });

    // Notify active admins non-blockingly
    try {
      const admins = await User.find({
        roleName: { $in: ['SUPER_ADMIN', 'ADMIN'] },
        isActive: true,
      })
        .select('_id')
        .lean();

      if (admins.length > 0) {
        const title =
          source === 'NEWSLETTER'
            ? 'New Newsletter Subscriber'
            : source === 'QUICK_CALLBACK'
            ? `Callback Request: ${inquiry.name}`
            : `New Course Inquiry: ${inquiry.name}`;
        const msgBody =
          source === 'NEWSLETTER'
            ? `${cleanEmail} subscribed via website newsletter.`
            : `${inquiry.name} (${cleanPhone}${cleanEmail ? ` · ${cleanEmail}` : ''}) inquired about ${resolvedCourse || 'General Counselling'}.`;

        await Notification.insertMany(
          admins.map((admin) => ({
            recipient: admin._id,
            targetRole: 'ADMIN',
            title,
            message: msgBody,
            type: 'INFO',
            link: '/admin/inquiries',
          }))
        );
      }
    } catch {
      // Never fail public inquiry submission if notifications error
    }

    await logAudit({
      req,
      actorEmail: cleanEmail || cleanPhone || 'anonymous',
      role: 'PUBLIC',
      action: 'INQUIRY_SUBMITTED',
      targetCollection: 'inquiries',
      targetId: inquiry._id,
      details: { source, course: resolvedCourse, phone: cleanPhone },
    });

    return res.status(201).json({
      success: true,
      message:
        source === 'NEWSLETTER'
          ? 'Subscribed to Barrownz Learning Academy updates!'
          : 'Your inquiry has been submitted. Our admissions team will contact you shortly.',
      inquiryId: inquiry._id,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Admin endpoint to list, filter, search, and summarize inquiries.
 */
export async function listInquiries(req, res, next) {
  try {
    const { status, source, search } = req.query;
    const filter = {};

    if (status && status !== 'ALL') {
      filter.status = String(status).toUpperCase();
    }
    if (source && source !== 'ALL') {
      filter.source = String(source).toUpperCase();
    }
    if (search && String(search).trim()) {
      const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [
        { name: regex },
        { email: regex },
        { phone: regex },
        { course: regex },
        { subject: regex },
        { message: regex },
      ];
    }

    const [inquiries, statusAgg, sourceAgg] = await Promise.all([
      Inquiry.find(filter)
        .populate('assignedTo', 'name email roleName')
        .sort({ createdAt: -1 })
        .lean(),
      Inquiry.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Inquiry.aggregate([{ $group: { _id: '$source', count: { $sum: 1 } } }]),
    ]);

    const statusCounts = {
      NEW: 0,
      IN_PROGRESS: 0,
      CONVERTED: 0,
      RESOLVED: 0,
      SPAM: 0,
    };
    let totalAll = 0;
    for (const row of statusAgg) {
      if (row._id in statusCounts) statusCounts[row._id] = row.count;
      totalAll += row.count;
    }

    const sourceCounts = {
      CONTACT_FORM: 0,
      QUICK_CALLBACK: 0,
      NEWSLETTER: 0,
    };
    for (const row of sourceAgg) {
      if (row._id in sourceCounts) sourceCounts[row._id] = row.count;
    }

    return res.status(200).json({
      success: true,
      count: inquiries.length,
      inquiries,
      summary: {
        total: totalAll,
        ...statusCounts,
        ...sourceCounts,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Admin endpoint to update inquiry status, follow-up notes, or assigned staff.
 */
export async function updateInquiry(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid inquiry ID.' });
    }

    const existing = await Inquiry.findById(id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Inquiry not found.' });
    }

    const { status, adminNotes, assignedTo, course, subject } = req.body;

    if (status !== undefined) {
      existing.status = status;
      if (status !== 'NEW' && !existing.followedUpAt) {
        existing.followedUpAt = new Date();
      }
    }
    if (adminNotes !== undefined) {
      existing.adminNotes = adminNotes;
      existing.followedUpAt = new Date();
    }
    if (course !== undefined) existing.course = course;
    if (subject !== undefined) existing.subject = subject;

    if (assignedTo !== undefined) {
      if (!assignedTo) {
        existing.assignedTo = null;
      } else {
        if (!mongoose.Types.ObjectId.isValid(assignedTo)) {
          return res.status(400).json({ success: false, message: 'Invalid assigned staff ID.' });
        }
        const staff = await User.findById(assignedTo).select('_id').lean();
        if (!staff) {
          return res.status(404).json({ success: false, message: 'Assigned staff user not found.' });
        }
        existing.assignedTo = staff._id;
      }
    }

    await existing.save();
    const populated = await Inquiry.findById(existing._id)
      .populate('assignedTo', 'name email roleName')
      .lean();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'INQUIRY_UPDATED',
      targetCollection: 'inquiries',
      targetId: existing._id,
      details: { status: existing.status, hasNotes: Boolean(existing.adminNotes) },
    });

    return res.status(200).json({
      success: true,
      message: 'Inquiry updated successfully.',
      inquiry: populated,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Admin endpoint to permanently delete spam or duplicate inquiry.
 */
export async function deleteInquiry(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid inquiry ID.' });
    }

    const deleted = await Inquiry.findByIdAndDelete(id).lean();
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Inquiry not found.' });
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'INQUIRY_DELETED',
      targetCollection: 'inquiries',
      targetId: id,
      details: { email: deleted.email, phone: deleted.phone, source: deleted.source },
    });

    return res.status(200).json({
      success: true,
      message: 'Inquiry deleted successfully.',
    });
  } catch (err) {
    return next(err);
  }
}
