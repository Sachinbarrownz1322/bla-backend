import mongoose from "mongoose";

const CourseSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    imageUrl: {
      type: String,
      trim: true,
      default: '',
    }, // e.g., BLA-FS-MERN, BLA-PY-AI, BLA-DM-SEO
    title: {
      type: String,
      required: [true, "Course title is required"],
      trim: true,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    category: {
      type: String,
      required: true,
      enum: [
        "Web Development",
        "Programming Languages",
        "Digital Marketing & SEO",
        "Data Analytics & AI",
        "Design & Multimedia",
        "Database Engineering",
        "Industrial & Summer Training",
      ],
    },
    durationWeeks: {
      type: Number,
      default: 6,
      min: [1, "Duration must be at least 1 week"],
    },
    durationDays: {
      type: Number,
      default: 42,
      min: [1, "Duration must be at least 1 day"],
    },
    startDate: {
      type: Date,
      default: null,
    },
    endDate: {
      type: Date,
      default: null,
    },
    fee: {
      amount: {
        type: Number,
        required: true,
        min: [0, "Course fee cannot be negative"],
      },
      currency: { type: String, default: "INR" },
      feeType: { type: String, enum: ["ONE_TIME", "INSTALLMENT", "MONTHLY"], default: "ONE_TIME" },
      discountPercent: { type: Number, default: 0, min: 0, max: 100 },
      discountDueDate: { type: Date, default: null },
    },
    syllabusUrl: {
      type: String,
      default: "",
    },
    description: {
      type: String,
      default: "",
    },
    isActive: {
      type: Boolean,
      default: true,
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
    collection: "courses",
  }
);

CourseSchema.index({ category: 1, isActive: 1 });

export const Course = mongoose.models.Course || mongoose.model("Course", CourseSchema);
export default Course;
