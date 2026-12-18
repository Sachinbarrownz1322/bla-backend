import mongoose from 'mongoose';
import JobApplication from '../models/JobApplication.js';
import { getCareerApplicantHrPolicy } from '../middleware/careerApplicantAccess.js';

const APPLICATION_STATUSES = ['NEW', 'REVIEWED', 'SHORTLISTED', 'REJECTED'];
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function listCareerApplications(req, res, next) {
  try {
    const hrPolicy = getCareerApplicantHrPolicy(req);
    if (!hrPolicy.allowed) {
      return res.status(403).json({ success: false, message: hrPolicy.reason });
    }
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const filter = {};
    if (hrPolicy.scope === 'ASSIGNED_JOBS') {
      const assignedIds = hrPolicy.jobIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
      if (assignedIds.length === 0) {
        return res.status(403).json({ success: false, message: 'No assigned jobs are configured for HR applicant access.' });
      }
      filter.job = { $in: assignedIds };
    }
    if (req.query.status) {
      const status = String(req.query.status).toUpperCase();
      if (!APPLICATION_STATUSES.includes(status)) return res.status(400).json({ success: false, message: 'Invalid application status.' });
      filter.status = status;
    }
    if (req.query.jobId) {
      if (!mongoose.Types.ObjectId.isValid(String(req.query.jobId))) return res.status(400).json({ success: false, message: 'Invalid job ID.' });
      if (hrPolicy.scope === 'ASSIGNED_JOBS' && !hrPolicy.jobIds.includes(String(req.query.jobId).toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Access denied: job is outside your assigned jobs.' });
      }
      // Keep the authorization scope as a database constraint and honor the requested assigned job.
      filter.job = hrPolicy.scope === 'ASSIGNED_JOBS'
        ? { $in: [String(req.query.jobId).toLowerCase()] }
        : req.query.jobId;
    }
    const search = String(req.query.search || '').trim().slice(0, 100);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), 'i');
      filter.$or = ['applicantName', 'email', 'phone', 'jobTitle'].map((field) => ({ [field]: pattern }));
    }
    const [applications, total] = await Promise.all([
      JobApplication.find(filter).select('job jobTitle applicantName email phone status createdAt').populate('job', 'title slug').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      JobApplication.countDocuments(filter),
    ]);
    return res.json({ success: true, applications, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) { return next(err); }
}

export async function getCareerApplication(req, res, next) {
  try {
    const hrPolicy = getCareerApplicantHrPolicy(req);
    if (!hrPolicy.allowed) {
      return res.status(403).json({ success: false, message: hrPolicy.reason });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid application ID.' });
    const application = await JobApplication.findById(req.params.id).populate('job', 'title slug department').lean();
    if (!application) return res.status(404).json({ success: false, message: 'Application not found.' });
    if (hrPolicy.scope === 'ASSIGNED_JOBS') {
      const assignedIds = hrPolicy.jobIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
      if (!application.job || !assignedIds.includes(String(application.job._id))) {
        return res.status(403).json({ success: false, message: 'Access denied: application is outside your assigned jobs.' });
      }
    }
    return res.json({ success: true, application });
  } catch (err) { return next(err); }
}

export async function updateCareerApplicationStatus(req, res, next) {
  try {
    const hrPolicy = getCareerApplicantHrPolicy(req);
    if (!hrPolicy.allowed) {
      return res.status(403).json({ success: false, message: hrPolicy.reason });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid application ID.' });
    const status = String(req.body?.status || '').toUpperCase();
    if (!APPLICATION_STATUSES.includes(status)) return res.status(400).json({ success: false, message: 'Invalid application status.' });
    const updateFilter = hrPolicy.scope === 'ASSIGNED_JOBS'
      ? { _id: req.params.id, job: { $in: hrPolicy.jobIds.filter((id) => mongoose.Types.ObjectId.isValid(id)) } }
      : { _id: req.params.id };
    const application = await JobApplication.findOneAndUpdate(updateFilter, {
      $set: { status, statusChangedBy: req.user.id, statusChangedAt: new Date() },
    }, { returnDocument: 'after', runValidators: true }).populate('job', 'title slug').lean();
    if (!application) {
      const exists = await JobApplication.exists({ _id: req.params.id });
      return res.status(exists ? 403 : 404).json({ success: false, message: exists ? 'Access denied: application is outside your assigned jobs.' : 'Application not found.' });
    }
    return res.json({ success: true, application });
  } catch (err) { return next(err); }
}
