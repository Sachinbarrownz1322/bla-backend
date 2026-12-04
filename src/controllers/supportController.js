import crypto from 'node:crypto';
import SupportTicket from '../models/SupportTicket.js';
import SupportTicketMessage from '../models/SupportTicketMessage.js';

function isStaff(roleName) {
  return ['SUPER_ADMIN', 'ADMIN', 'HR'].includes(roleName);
}

export async function listSupportTickets(req, res, next) {
  try {
    const filter = {};
    if (req.user.roleName === 'STUDENT') {
      filter.student = req.user.id;
    }
    if (req.query.status) filter.status = String(req.query.status).toUpperCase();
    if (req.query.category) filter.category = String(req.query.category).toUpperCase();
    if (req.query.priority) filter.priority = String(req.query.priority).toUpperCase();
    if (req.query.search) {
      const rx = new RegExp(String(req.query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ ticketNumber: rx }, { subject: rx }];
    }
    const items = await SupportTicket.find(filter)
      .populate('student', 'name email')
      .populate('assignedTo', 'name email roleName')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return res.status(200).json({ success: true, items });
  } catch (err) {
    return next(err);
  }
}

export async function createSupportTicket(req, res, next) {
  try {
    const { category, subject, description, priority, courseId, batchId } = req.body;
    if (!subject || !description) {
      return res.status(400).json({ success: false, message: 'subject and description are required.' });
    }
    const ticketNumber = `TKT-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const ticket = await SupportTicket.create({
      ticketNumber,
      student: req.user.id,
      course: courseId || null,
      batch: batchId || null,
      category: ['TECHNICAL', 'FEES', 'ATTENDANCE', 'COURSE', 'TRAINER', 'CERTIFICATE', 'OTHER'].includes(String(category || 'OTHER').toUpperCase())
        ? String(category || 'OTHER').toUpperCase()
        : 'OTHER',
      subject: String(subject).trim(),
      description: String(description).trim(),
      priority: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(String(priority || 'MEDIUM').toUpperCase())
        ? String(priority || 'MEDIUM').toUpperCase()
        : 'MEDIUM',
      status: 'OPEN',
    });
    return res.status(201).json({ success: true, ticket });
  } catch (err) {
    return next(err);
  }
}

export async function getSupportTicketById(req, res, next) {
  try {
    const ticket = await SupportTicket.findById(req.params.id)
      .populate('student', 'name email')
      .populate('assignedTo', 'name email roleName')
      .lean();
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found.' });
    if (req.user.roleName === 'STUDENT' && String(ticket.student?._id || ticket.student) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    const msgFilter = { ticket: ticket._id };
    if (req.user.roleName === 'STUDENT') msgFilter.visibility = 'PUBLIC';
    const messages = await SupportTicketMessage.find(msgFilter)
      .populate('sender', 'name email roleName')
      .sort({ createdAt: 1 })
      .lean();
    return res.status(200).json({ success: true, ticket, messages });
  } catch (err) {
    return next(err);
  }
}

export async function assignSupportTicket(req, res, next) {
  try {
    const ticket = await SupportTicket.findByIdAndUpdate(
      req.params.id,
      { $set: { assignedTo: req.body?.assignedTo || null } },
      { returnDocument: 'after' }
    ).lean();
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found.' });
    return res.status(200).json({ success: true, ticket });
  } catch (err) {
    return next(err);
  }
}

export async function updateSupportTicketStatus(req, res, next) {
  try {
    const status = String(req.body?.status || '').toUpperCase();
    const priority = req.body?.priority ? String(req.body.priority).toUpperCase() : undefined;
    const update = {};
    if (status) {
      if (!['OPEN', 'IN_PROGRESS', 'WAITING_FOR_STUDENT', 'RESOLVED', 'CLOSED', 'REOPENED'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Invalid ticket status.' });
      }
      update.status = status;
      if (status === 'RESOLVED') update.resolvedAt = new Date();
      if (status === 'CLOSED') update.closedAt = new Date();
    }
    if (priority && ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priority)) {
      update.priority = priority;
    }
    const ticket = await SupportTicket.findByIdAndUpdate(req.params.id, { $set: update }, { returnDocument: 'after' }).lean();
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found.' });
    return res.status(200).json({ success: true, ticket });
  } catch (err) {
    return next(err);
  }
}

export async function addSupportTicketMessage(req, res, next) {
  try {
    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found.' });
    if (req.user.roleName === 'STUDENT' && String(ticket.student) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    const message = String(req.body?.message || '').trim();
    if (!message) return res.status(400).json({ success: false, message: 'Message is required.' });

    const requestedVis = String(req.body?.visibility || 'PUBLIC').toUpperCase();
    const visibility = isStaff(req.user.roleName) && requestedVis === 'INTERNAL' ? 'INTERNAL' : 'PUBLIC';

    const msg = await SupportTicketMessage.create({
      ticket: ticket._id,
      sender: req.user.id,
      senderRole: req.user.roleName,
      message,
      visibility,
    });
    return res.status(201).json({ success: true, message: msg });
  } catch (err) {
    return next(err);
  }
}

export async function reopenSupportTicket(req, res, next) {
  try {
    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found.' });
    if (req.user.roleName === 'STUDENT' && String(ticket.student) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    if (!['RESOLVED', 'CLOSED'].includes(ticket.status)) {
      return res.status(400).json({ success: false, message: 'Only resolved or closed tickets can be reopened.' });
    }
    ticket.status = 'REOPENED';
    await ticket.save();
    return res.status(200).json({ success: true, ticket });
  } catch (err) {
    return next(err);
  }
}
