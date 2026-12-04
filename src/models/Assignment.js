import mongoose from 'mongoose';

const AssignmentSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    instructions: { type: String, default: '', trim: true },
    course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    batch: { type: mongoose.Schema.Types.ObjectId, ref: 'Batch', required: true, index: true },
    module: { type: String, default: 'General', trim: true },
    attachments: [
      {
        storageKey: { type: String, required: true },
        originalName: { type: String, required: true },
        mimeType: { type: String, required: true },
        size: { type: Number, required: true },
      },
    ],
    allowedSubmissionModes: {
      type: [String],
      enum: ['FILE', 'TEXT'],
      default: ['FILE', 'TEXT'],
    },
    dueDate: { type: Date, required: true },
    maximumMarks: { type: Number, required: true, min: 1 },
    allowLateSubmission: { type: Boolean, default: false },
    status: { type: String, enum: ['DRAFT', 'PUBLISHED', 'CLOSED', 'ARCHIVED'], default: 'DRAFT', index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    publishedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'assignments' }
);

AssignmentSchema.index({ batch: 1, status: 1, dueDate: 1 });

export const Assignment =
  mongoose.models.Assignment || mongoose.model('Assignment', AssignmentSchema);
export default Assignment;
