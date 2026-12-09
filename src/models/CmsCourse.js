import mongoose from 'mongoose';

const CmsCourseSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    shortDescription: { type: String, default: '', trim: true },
    description: { type: String, default: '', trim: true },
    imageUrl: { type: String, default: '', trim: true },
    bannerUrl: { type: String, default: '', trim: true },
    category: { type: String, default: 'General', trim: true },
    durationLabel: { type: String, default: '', trim: true },
    highlights: [{ type: String, trim: true }],
    syllabus: [
      {
        moduleTitle: { type: String, trim: true },
        topics: [{ type: String, trim: true }],
      },
    ],
    outcomes: [{ type: String, trim: true }],
    careerOpportunities: [{ type: String, trim: true }],
    faqs: [
      {
        question: { type: String, trim: true },
        answer: { type: String, trim: true },
      },
    ],
    seoTitle: { type: String, default: '', trim: true },
    seoDescription: { type: String, default: '', trim: true },
    publicPriceLabel: { type: String, default: '', trim: true },
    status: {
      type: String,
      enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'],
      default: 'DRAFT',
      index: true,
    },
    displayOrder: { type: Number, default: 0, index: true },
    isFeatured: { type: Boolean, default: false, index: true },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

CmsCourseSchema.index({ status: 1, isDeleted: 1, displayOrder: 1 });

export const CmsCourse =
  mongoose.models.CmsCourse || mongoose.model('CmsCourse', CmsCourseSchema);

export default CmsCourse;
