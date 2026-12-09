import mongoose from 'mongoose';

const CmsJobSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    department: { type: String, default: 'General', trim: true, index: true },
    location: { type: String, default: 'Lucknow', trim: true, index: true },
    employmentType: {
      type: String,
      enum: ['Full-Time', 'Part-Time', 'Internship', 'Contract'],
      default: 'Full-Time',
      index: true,
    },
    workplaceMode: {
      type: String,
      enum: ['On-site', 'Hybrid', 'Remote'],
      default: 'On-site',
    },
    experienceRange: { type: String, default: '0-2 Years', trim: true },
    shortDescription: { type: String, default: '', trim: true },
    description: { type: String, default: '', trim: true },
    responsibilities: [{ type: String, trim: true }],
    skills: [{ type: String, trim: true }],
    qualifications: [{ type: String, trim: true }],
    benefits: [{ type: String, trim: true }],
    applicationInstructions: { type: String, default: '', trim: true },
    externalApplyUrl: { type: String, default: '', trim: true },
    applicationDeadline: { type: Date, default: null },
    isFeatured: { type: Boolean, default: false, index: true },
    status: {
      type: String,
      enum: ['DRAFT', 'PUBLISHED', 'CLOSED', 'ARCHIVED'],
      default: 'DRAFT',
      index: true,
    },
    seoTitle: { type: String, default: '', trim: true },
    seoDescription: { type: String, default: '', trim: true },
    source: {
      type: String,
      enum: ['CMS', 'EXTERNAL_ERP'],
      default: 'CMS',
      index: true,
    },
    externalJobId: { type: String, default: null, trim: true },
    lastSyncedAt: { type: Date, default: null },
    syncStatus: { type: String, default: '', trim: true },
    lastSyncError: { type: String, default: '', trim: true },
    externalStatus: { type: String, default: '', trim: true },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

CmsJobSchema.index({ externalJobId: 1 }, { unique: true, sparse: true });
CmsJobSchema.index({ status: 1, isDeleted: 1, createdAt: -1 });

export const CmsJob = mongoose.models.CmsJob || mongoose.model('CmsJob', CmsJobSchema);
export default CmsJob;
