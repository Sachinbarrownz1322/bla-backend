import mongoose from "mongoose";

const AssessmentSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    }, // e.g., TEST-MERN-2026-01
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      default: null,
    },
    courseName: {
      type: String,
      default: "",
      trim: true,
    },
    batch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Batch",
      default: null,
    },
    batchName: {
      type: String,
      default: "",
      trim: true,
    },
    description: {
      type: String,
      default: "",
    },
    durationMinutes: {
      type: Number,
      required: true,
      default: 60,
      min: [1, "Duration must be at least 1 minute"],
    },
    totalMarks: {
      type: Number,
      required: true,
      default: 100,
      min: [1, "Total marks must be at least 1"],
    },
    passingPercentage: {
      type: Number,
      required: true,
      default: 60,
      min: [0, "Passing percentage cannot be less than 0"],
      max: [100, "Passing percentage cannot exceed 100"],
    },
    certificateTheme: {
      type: String,
      default: "original-bla-blue-gold",
    },
    negativeMarking: {
      isAllowed: { type: Boolean, default: false },
      penalty: {
        type: Number,
        default: 0,
        min: [0, "Negative marking penalty cannot be negative"],
      }, // e.g. 0.25
    },
    instructions: [
      {
        type: String,
      },
    ],
    // Time Window for scheduled tests
    startTime: {
      type: Date,
      default: null,
    },
    endTime: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ["DRAFT", "SCHEDULED", "LIVE", "COMPLETED", "ARCHIVED"],
      default: "DRAFT",
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    isEnabled: {
      type: Boolean,
      default: true,
      index: true,
    },
    shareTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    shareTokenActive: {
      type: Boolean,
      default: false,
    },
    shareTokenCreatedAt: {
      type: Date,
      default: null,
    },
    certificateConfig: {
      enabled: { type: Boolean, default: false },
      template: { type: String, default: 'BLA_PARTICIPATION_DEFAULT', trim: true },
      certificateType: {
        type: String,
        enum: ['ASSESSMENT_PARTICIPATION', 'ACHIEVEMENT', 'MERIT'],
        default: 'ASSESSMENT_PARTICIPATION',
        trim: true,
      },
      title: { type: String, default: 'Certificate of Participation', trim: true },
      statement: {
        type: String,
        default: 'This is to certify that [Student Name] has participated in [Assessment Name] held on [Issue Date] (Certificate No: [Certificate Number]).',
        trim: true,
      },
      issuingOrganization: { type: String, default: 'Barrownz Learning Academy', trim: true },
      authorizedSignatory: { type: String, default: 'Director, Barrownz Learning Academy', trim: true },
    },
  },
  {
    timestamps: true,
    collection: "assessments",
  }
);

AssessmentSchema.index({ course: 1, status: 1 });
AssessmentSchema.index({ batch: 1 });
AssessmentSchema.index({ shareTokenHash: 1 }, { unique: true, sparse: true });

export const Assessment = mongoose.models.Assessment || mongoose.model("Assessment", AssessmentSchema);
export default Assessment;
