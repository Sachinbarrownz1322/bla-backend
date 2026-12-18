import mongoose from 'mongoose';

const JobApplicationSchema = new mongoose.Schema(
  {
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'CmsJob', required: true, index: true },
    jobTitle: { type: String, required: true, trim: true },
    applicantName: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, required: true, trim: true },
    currentLocation: { type: String, default: '', trim: true },
    experience: { type: String, default: '', trim: true },
    coverLetter: { type: String, default: '', trim: true },
    consentGiven: { type: Boolean, required: true, default: false },
    status: {
      type: String,
      enum: ['NEW', 'REVIEWED', 'SHORTLISTED', 'REJECTED'],
      default: 'NEW',
    },
    statusChangedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    statusChangedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

JobApplicationSchema.index({ job: 1, email: 1 }, { unique: true });

export const JobApplication =
  mongoose.models.JobApplication || mongoose.model('JobApplication', JobApplicationSchema);
export default JobApplication;
