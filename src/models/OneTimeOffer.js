import mongoose from 'mongoose';

const OneTimeOfferSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    applicableCourses: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Course' }],
    offerType: { type: String, enum: ['FLAT', 'PERCENTAGE'], required: true, default: 'FLAT' },
    discountValue: { type: Number, required: true, min: 0 },
    minPayableAmount: { type: Number, default: 0, min: 0 },
    startDate: { type: Date, required: true, default: Date.now },
    expiryDate: { type: Date, required: true },
    isActive: { type: Boolean, default: true },
    maxUsage: { type: Number, default: 0, min: 0 },
    usedCount: { type: Number, default: 0, min: 0 },
    allowStackingWithDiscount: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'one_time_offers' }
);

export const OneTimeOffer =
  mongoose.models.OneTimeOffer || mongoose.model('OneTimeOffer', OneTimeOfferSchema);
export default OneTimeOffer;
