import mongoose from "mongoose";

const BatchSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    }, // e.g., BLA-2026-MERN-B1
    name: {
      type: String,
      required: true,
      trim: true,
    },
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      required: true,
    },
    trainer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    coTrainers: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
      ],
      default: [],
      validate: {
        validator: function (v) {
          if (!Array.isArray(v)) return true;
          const ids = v.map((id) => String(id));
          if (new Set(ids).size !== ids.length) return false;
          if (this.trainer && ids.includes(String(this.trainer))) return false;
          return true;
        },
        message: "Co-trainers must be unique and cannot duplicate the primary trainer",
      },
    },
    mode: {
      type: String,
      enum: ["Classroom", "Hybrid", "Online Live"],
      default: "Classroom",
    },
    timing: {
      startTime: { type: String, default: "10:00 AM" },
      endTime: { type: String, default: "12:00 PM" },
      days: [{ type: String, enum: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] }],
    },
    startDate: {
      type: Date,
      required: true,
    },
    endDate: {
      type: Date,
      default: null,
    },
    maxCapacity: {
      type: Number,
      default: 30,
      min: [1, "Maximum capacity must be at least 1"],
    },
    students: [
      {
        student: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        otrProfile: { type: mongoose.Schema.Types.ObjectId, ref: "OTRProfile" },
        enrolledAt: { type: Date, default: Date.now },
        status: { type: String, enum: ["ACTIVE", "COMPLETED", "DROPPED"], default: "ACTIVE" },
      },
    ],
    status: {
      type: String,
      enum: ["PENDING_APPROVAL", "UPCOMING", "ONGOING", "COMPLETED", "ARCHIVED", "APPROVED", "REJECTED"],
      default: "UPCOMING",
      index: true,
    },
    approvalStatus: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED"],
      default: "APPROVED",
      index: true,
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    approvedAt: { type: Date, default: null },
    rejectionReason: { type: String, trim: true, default: "" },
  },
  {
    timestamps: true,
    collection: "batches",
  }
);

BatchSchema.index({ course: 1, status: 1 });
BatchSchema.index({ trainer: 1, status: 1 });
BatchSchema.index({ coTrainers: 1 });
BatchSchema.index({ "students.student": 1 });
BatchSchema.index({ "students.otrProfile": 1 });

export const Batch = mongoose.models.Batch || mongoose.model("Batch", BatchSchema);
export default Batch;
