import mongoose from 'mongoose';

const FeeLedgerSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    otrProfile: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OTRProfile',
      default: null,
    },
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      default: null,
    },
    courseTitle: {
      type: String,
      default: '',
      trim: true,
    },
    courseFee: {
      type: Number,
      required: true,
      min: 0,
    },
    registrationFee: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    previouslyPaidRegistrationFee: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    totalPayable: {
      type: Number,
      required: true,
      min: 0,
    },
    amountPaid: {
      type: Number,
      required: true,
      min: 0,
    },
    paymentMode: {
      type: String,
      enum: ['UPI', 'CASH', 'BANK_TRANSFER', 'CARD', 'RAZORPAY'],
      default: 'UPI',
    },
    transactionRef: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ['PAID', 'PENDING', 'FAILED', 'REFUNDED'],
      default: 'PAID',
    },
    remarks: {
      type: String,
      default: '',
      trim: true,
    },
    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    refundDecision: {
      decision: { type: String, enum: ['RETAIN_BENEFIT', 'REVERSE_BENEFIT', null], default: null },
      reason: { type: String, default: '', trim: true },
      decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      decidedAt: { type: Date, default: null },
      previousRegistrationFeePaid: { type: Boolean, default: null },
      newRegistrationFeePaid: { type: Boolean, default: null },
    },
  },
  { timestamps: true }
);

export const FeeLedger = mongoose.models.FeeLedger || mongoose.model('FeeLedger', FeeLedgerSchema);
