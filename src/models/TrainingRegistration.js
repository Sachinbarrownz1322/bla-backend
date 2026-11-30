import mongoose from 'mongoose';

const TrainingRegistrationSchema = new mongoose.Schema(
  {
    trainingMode: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, trim: true },
    trainingType: { type: String, required: true, trim: true },
    technology: { type: String, required: true, trim: true },
    education: { type: String, required: true, trim: true },
    currentYear: { type: String, required: true, trim: true },
    fatherName: { type: String, required: true, trim: true },
    email: { type: String, trim: true, default: '' },
    alternateMobile: { type: String, trim: true, default: '' },
    collegeName: { type: String, required: true, trim: true },
    paymentType: {
      type: String,
      enum: ['REGISTRATION', 'FULL'],
      default: 'REGISTRATION',
    },
    amountPaid: { type: Number, required: true, min: 0 },
    paymentStatus: {
      type: String,
      enum: ['PAID', 'PENDING', 'FAILED'],
      default: 'PAID',
    },
    paymentMode: { type: String, default: 'TEST_PAY' },
    transactionRef: { type: String, required: true, unique: true },
  },
  { timestamps: true, collection: 'training_registrations' }
);

export const TrainingRegistration =
  mongoose.models.TrainingRegistration ||
  mongoose.model('TrainingRegistration', TrainingRegistrationSchema);

export default TrainingRegistration;
