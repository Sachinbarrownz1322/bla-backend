import mongoose from "mongoose";

const VerificationOTPSchema = new mongoose.Schema(
  {
    channel: {
      type: String,
      enum: ["EMAIL", "MOBILE"],
      required: true,
    },
    target: {
      type: String,
      required: true,
      trim: true,
    },
    otpHash: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    lastSentAt: {
      type: Date,
      default: Date.now,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    verified: {
      type: Boolean,
      default: false,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    consumed: {
      type: Boolean,
      default: false,
    },
    consumedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: "verification_otps",
  }
);

VerificationOTPSchema.index({ channel: 1, target: 1 }, { unique: true });
VerificationOTPSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });

export const VerificationOTP =
  mongoose.models.VerificationOTP || mongoose.model("VerificationOTP", VerificationOTPSchema);
export default VerificationOTP;
