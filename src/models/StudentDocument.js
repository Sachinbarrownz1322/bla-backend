import mongoose from "mongoose";

const StudentDocumentSchema = new mongoose.Schema(
  {
    otrProfile: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "OTRProfile",
      required: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    docType: {
      type: String,
      required: true,
      enum: ["MARKSHEET", "COLLEGE_ID", "PHOTO", "SIGNATURE", "CERTIFICATE", "OTHER"],
    },
    fileName: {
      type: String,
      required: true,
    },
    fileUrl: {
      type: String,
      required: true,
    },
    storageKey: {
      type: String,
      default: "",
      trim: true,
    },
    fileSize: {
      type: Number, // in bytes
      default: 0,
      min: [0, "File size cannot be negative"],
    },
    mimeType: {
      type: String,
      default: "",
    },
    isVerified: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED", "RESUBMISSION_REQUIRED"],
      default: "PENDING",
      index: true,
    },
    remarks: {
      type: String,
      trim: true,
      default: "",
    },
    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: "student_documents",
  }
);

StudentDocumentSchema.index({ otrProfile: 1, docType: 1 });

export const StudentDocument = mongoose.models.StudentDocument || mongoose.model("StudentDocument", StudentDocumentSchema);
export default StudentDocument;
