import mongoose from 'mongoose';

const LearningMaterialSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    batch: { type: mongoose.Schema.Types.ObjectId, ref: 'Batch', required: true, index: true },
    module: { type: String, default: 'General', trim: true },
    lesson: { type: String, default: '', trim: true },
    type: { type: String, enum: ['FILE', 'VIDEO'], required: true },
    file: {
      storageKey: { type: String, default: null },
      originalName: { type: String, default: null },
      mimeType: { type: String, default: null },
      size: { type: Number, default: 0 },
    },
    videoUrl: { type: String, default: null, trim: true },
    videoProvider: { type: String, enum: ['YOUTUBE', 'VIMEO', null], default: null },
    status: { type: String, enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'], default: 'DRAFT', index: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    publishedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'learning_materials' }
);

LearningMaterialSchema.index({ batch: 1, status: 1, createdAt: -1 });
LearningMaterialSchema.index({ course: 1, module: 1 });

export const LearningMaterial =
  mongoose.models.LearningMaterial || mongoose.model('LearningMaterial', LearningMaterialSchema);
export default LearningMaterial;
