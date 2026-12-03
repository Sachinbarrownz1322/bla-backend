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
    enrollmentFee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'EnrollmentFee',
      default: null,
      index: true,
    },
    entryType: {
      type: String,
      enum: ['PAYMENT', 'DISCOUNT_CREDIT', 'LATE_FEE_DEBIT', 'REFUND_REVERSAL', 'MANUAL_ADJUSTMENT'],
      default: 'PAYMENT',
      index: true,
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
    installmentAllocations: {
      type: [
        {
          installment: { type: mongoose.Schema.Types.ObjectId, ref: 'FeeInstallment', required: true },
          amount: { type: Number, required: true, min: 0 },
        },
      ],
      default: [],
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
    discountRequest: {
      status: {
        type: String,
        enum: ['NONE', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'],
        default: 'NONE',
      },
      discountType: { type: String, enum: ['AMOUNT', 'PERCENT', null], default: null },
      requestedValue: { type: Number, default: 0, min: 0 },
      approvedDiscountAmount: { type: Number, default: 0, min: 0 },
      reason: { type: String, default: '', trim: true },
      decisionRemarks: { type: String, default: '', trim: true },
      initiatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      initiatedAt: { type: Date, default: null },
      decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      decidedAt: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

export const FeeLedger = mongoose.models.FeeLedger || mongoose.model('FeeLedger', FeeLedgerSchema);
