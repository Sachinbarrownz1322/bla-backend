import mongoose from "mongoose";

const InquirySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      default: "",
      validate: {
        validator: function (v) {
          if (this.source === "CONTACT_FORM" || this.source === "QUICK_CALLBACK") {
            return Boolean(v && v.trim().length > 0);
          }
          return true;
        },
        message: "Name is required for inquiry submissions",
      },
    },
    email: {
      type: String,
      lowercase: true,
      trim: true,
      default: "",
      validate: {
        validator: function (v) {
          if (this.source !== "QUICK_CALLBACK" && (!v || !v.trim())) {
            return false;
          }
          return !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
        },
        message: "Please provide a valid email address",
      },
    },
    phone: {
      type: String,
      trim: true,
      default: "",
      validate: {
        validator: function (v) {
          if ((this.source === "CONTACT_FORM" || this.source === "QUICK_CALLBACK") && (!v || !v.trim())) {
            return false;
          }
          return !v || /^(?:\+91|91|0)?[6-9]\d{9}$/.test(v);
        },
        message: "Please provide a valid 10-digit Indian phone number",
      },
    },
    course: {
      type: String,
      trim: true,
      default: "",
    },
    subject: {
      type: String,
      trim: true,
      default: "",
    },
    message: {
      type: String,
      trim: true,
      default: "",
    },
    source: {
      type: String,
      required: true,
      enum: ["CONTACT_FORM", "QUICK_CALLBACK", "NEWSLETTER"],
      default: "CONTACT_FORM",
    },
    status: {
      type: String,
      required: true,
      enum: ["NEW", "IN_PROGRESS", "CONVERTED", "RESOLVED", "SPAM"],
      default: "NEW",
    },
    adminNotes: {
      type: String,
      trim: true,
      default: "",
    },
    followedUpAt: {
      type: Date,
      default: null,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
    collection: "inquiries",
  }
);

InquirySchema.index({ status: 1, createdAt: -1 });
InquirySchema.index({ source: 1, status: 1 });
InquirySchema.index({ email: 1 });

export const Inquiry = mongoose.models.Inquiry || mongoose.model("Inquiry", InquirySchema);
export default Inquiry;
