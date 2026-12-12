import mongoose from 'mongoose';

const PublicAssessmentAttemptSchema = new mongoose.Schema(
  {
    assessment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assessment', required: true, index: true },
    accessCode: { type: String, required: true, trim: true, uppercase: true, index: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    college: { type: String, trim: true, default: '' },
    currentYear: { type: String, trim: true, default: '' },
    course: { type: String, trim: true, default: '' },
    answers: { type: mongoose.Schema.Types.Mixed, default: {} },
    score: { type: Number, required: true, default: 0 },
    totalMarks: { type: Number, required: true, default: 0 },
    percentage: { type: Number, required: true, default: 0 },
    passed: { type: Boolean, default: false },
    proctorFlags: { type: [mongoose.Schema.Types.Mixed], default: [] },
    restartCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const PublicAssessmentAttempt =
  mongoose.models.PublicAssessmentAttempt ||
  mongoose.model('PublicAssessmentAttempt', PublicAssessmentAttemptSchema);
