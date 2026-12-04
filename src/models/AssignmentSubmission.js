import mongoose from 'mongoose';

const AssignmentSubmissionSchema = new mongoose.Schema(
  {
    assignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', required: true, index: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    textAnswer: { type: String, default: '', trim: true },
    uploadedFiles: [
      {
        storageKey: { type: String, required: true },
        originalName: { type: String, required: true },
        mimeType: { type: String, required: true },
        size: { type: Number, required: true },
      },
    ],
    submittedAt: { type: Date, default: Date.now, required: true },
    submissionStatus: { type: String, enum: ['SUBMITTED', 'LATE', 'RESUBMITTED'], default: 'SUBMITTED' },
    attemptNumber: { type: Number, required: true, min: 1 },
    marksAwarded: { type: Number, default: null, min: 0 },
    trainerFeedback: { type: String, default: '', trim: true },
    evaluatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    evaluatedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'assignment_submissions' }
);

AssignmentSubmissionSchema.index({ assignment: 1, student: 1, attemptNumber: 1 }, { unique: true });

export const AssignmentSubmission =
  mongoose.models.AssignmentSubmission || mongoose.model('AssignmentSubmission', AssignmentSubmissionSchema);
export default AssignmentSubmission;
