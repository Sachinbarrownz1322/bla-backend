import mongoose from 'mongoose';

const FeeInstallmentSchema = new mongoose.Schema(
  {
    enrollmentFee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'EnrollmentFee',
      required: true,
      index: true,
    },
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    installmentNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    amountDue: {
      type: Number,
      required: true,
      min: 0,
    },
    amountPaid: {
      type: Number,
      default: 0,
      min: 0,
    },
    dueDate: {
      type: Date,
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['UPCOMING', 'DUE', 'PARTIAL', 'PAID', 'OVERDUE', 'CANCELLED'],
      default: 'UPCOMING',
      index: true,
    },
    reminderStagesSent: {
      type: [String],
      default: [],
    },
    dueDateHistory: {
      type: [
        {
          previousDueDate: { type: Date, required: true },
          newDueDate: { type: Date, required: true },
          reason: { type: String, required: true, trim: true },
          changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
          changedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
    collection: 'fee_installments',
  }
);

FeeInstallmentSchema.index({ enrollmentFee: 1, installmentNumber: 1 }, { unique: true });

export const FeeInstallment =
  mongoose.models.FeeInstallment || mongoose.model('FeeInstallment', FeeInstallmentSchema);
export default FeeInstallment;
