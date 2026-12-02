import mongoose from "mongoose";

const CertificateSchema = new mongoose.Schema(
  {
    certificateId: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    }, // e.g., BLA-CERT-2026-98421
    studentName: {
      type: String,
      required: true,
      trim: true,
    },
    studentEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },
    studentCustomId: {
      type: String,
      trim: true,
      default: "",
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    otrProfile: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "OTRProfile",
      default: null,
    },
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      default: null,
    },
    courseTitle: {
      type: String,
      trim: true,
      default: "",
    },
    batch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Batch",
      default: null,
    },
    assessment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Assessment",
      default: null,
    },
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TestSubmission",
      default: null,
    },
    certificateType: {
      type: String,
      enum: ["TRAINING_COMPLETION", "INTERNSHIP", "WORKSHOP", "INDUSTRIAL_VISIT", "MERIT"],
      default: "TRAINING_COMPLETION",
    },
    issueDate: {
      type: Date,
      default: Date.now,
    },
    trainingStartDate: {
      type: Date,
      default: null,
    },
    trainingEndDate: {
      type: Date,
      default: null,
    },
    duration: {
      type: String,
      trim: true,
      default: "",
    },
    notificationStatus: {
      type: String,
      enum: ["PENDING", "SENT", "FAILED"],
      default: "PENDING",
    },
    notificationError: {
      type: String,
      default: "",
    },
    emailStatus: {
      type: String,
      enum: ["PENDING", "SENT", "FAILED", "SKIPPED"],
      default: "PENDING",
    },
    emailError: {
      type: String,
      default: "",
    },
    gradeOrScore: {
      type: String,
      default: "A",
    },
    category: {
      type: String,
      trim: true,
      default: "General Academic",
    },
    themeConfig: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    templateConfig: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    qrCodeData: {
      type: String,
      default: "",
    },
    verificationUrl: {
      type: String,
      default: "",
    },
    isRevoked: {
      type: Boolean,
      default: false,
    },
    revocationReason: {
      type: String,
      default: "",
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    issuedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
    collection: "certificates",
  }
);

CertificateSchema.index({ user: 1 });
CertificateSchema.index({ otrProfile: 1 });
CertificateSchema.index({ certificateType: 1 });
CertificateSchema.index({ assessment: 1 }, { sparse: true });

export const Certificate = mongoose.models.Certificate || mongoose.model("Certificate", CertificateSchema);
export default Certificate;
