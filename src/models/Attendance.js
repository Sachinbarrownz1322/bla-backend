import mongoose from "mongoose";

const AttendanceRecordSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    otrProfile: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "OTRProfile",
      required: true,
    },
    status: {
      type: String,
      required: true,
      enum: ["PRESENT", "ABSENT", "LATE", "EXCUSED"],
    },
    remarks: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false }
);

const AttendanceSchema = new mongoose.Schema(
  {
    batch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Batch",
      required: true,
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
    date: {
      type: Date,
      required: true,
    },
    sessionKey: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      default: "DEFAULT",
    },
    records: {
      type: [AttendanceRecordSchema],
      default: [],
      validate: {
        validator: function (v) {
          if (!Array.isArray(v)) return false;
          const ids = v.map((r) => String(r.student));
          return new Set(ids).size === ids.length;
        },
        message: "Duplicate student entries are not allowed within the same attendance session",
      },
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
    collection: "attendances",
  }
);

AttendanceSchema.index({ batch: 1, date: 1, sessionKey: 1 }, { unique: true });
AttendanceSchema.index({ trainer: 1, date: -1 });
AttendanceSchema.index({ "records.student": 1, date: -1 });

export const Attendance = mongoose.models.Attendance || mongoose.model("Attendance", AttendanceSchema);
export default Attendance;
