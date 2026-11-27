import mongoose from "mongoose";

const InquirySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      default: "",
      validate: {
        validator: function (v) {
          if (this.source === "CONTACT_FORM") {
            return Boolean(v && v.trim().length > 0);
          }
          return true;
        },
        message: "Name is required for contact form inquiries",
      },
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Please provide a valid email address"],
    },
    phone: {
      type: String,
      trim: true,
      default: "",
      validate: {
        validator: function (v) {
          return !v || /^(?:\+91|91|0)?[6-9]\d{9}$/.test(v);
        },
        message: "Please provide a valid 10-digit Indian phone number",
      },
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
      enum: ["CONTACT_FORM", "NEWSLETTER"],
      default: "CONTACT_FORM",
    },
    status: {
      type: String,
      required: true,
      enum: ["NEW", "IN_PROGRESS", "RESOLVED", "SPAM"],
      default: "NEW",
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
