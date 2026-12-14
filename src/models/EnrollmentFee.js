import mongoose from 'mongoose';

const EnrollmentFeeSchema = new mongoose.Schema(
  {
    enrollmentCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      immutable: true,
    },
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
      immutable: true,
    },
    otrProfile: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OTRProfile',
      default: null,
      immutable: true,
    },
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      required: true,
      immutable: true,
    },
    batch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Batch',
      default: null,
    },
    baseCourseFee: {
      type: Number,
      required: true,
      min: 0,
      immutable: true,
    },
    promoDiscountPercent: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
      immutable: true,
    },
    promoDiscountAmount: {
      type: Number,
      default: 0,
      min: 0,
      immutable: true,
    },
    netCourseFee: {
      type: Number,
      required: true,
      min: 0,
      immutable: true,
    },
    registrationFee: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      immutable: true,
    },
    previouslyPaidRegistrationFee: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      immutable: true,
    },
    originalTotalPayable: {
      type: Number,
      required: true,
      min: 0,
      immutable: true,
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true,
      trim: true,
      immutable: true,
    },
    snapshotAt: {
      type: Date,
      default: Date.now,
      required: true,
      immutable: true,
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'CANCELLED', 'COMPLETED'],
      default: 'ACTIVE',
      index: true,
    },
    pricingSource: {
      type: String,
      enum: ['ENROLLMENT_SNAPSHOT', 'LEGACY_FEE_LEDGER', 'LEGACY_UNRECONSTRUCTED'],
      default: 'ENROLLMENT_SNAPSHOT',
      required: true,
      immutable: true,
    },
    admissionStatus: {
      type: String,
      enum: ['ADMISSION_PENDING', 'COURSE_ASSIGNED', 'WAITING_FOR_BATCH', 'ENROLLED', 'CANCELLED'],
      default: 'ENROLLED',
    },
    admissionRemarks: {
      type: String,
      default: '',
      trim: true,
    },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    batchHistory: {
      type: [
        {
          batch: { type: mongoose.Schema.Types.ObjectId, ref: 'Batch' },
          assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
          assignedAt: { type: Date, default: Date.now },
          remarks: { type: String, default: '' },
        },
      ],
      default: [],
    },
    feeModificationHistory: {
      type: [
        {
          previousFee: { type: Number, required: true },
          revisedFee: { type: Number, required: true },
          difference: { type: Number, required: true },
          reason: { type: String, required: true, trim: true },
          modifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
          modifiedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
    collection: 'enrollment_fees',
  }
);

EnrollmentFeeSchema.index(
  { student: 1, course: 1 },
  { name: 'uniq_active_student_course_enrollment', unique: true, partialFilterExpression: { status: 'ACTIVE' } }
);

EnrollmentFeeSchema.pre('replaceOne', async function preventImmutableReplace(next) {
  const filter = this.getFilter();
  const replacement = this.getUpdate() || {};
  const existing = await this.model.findOne(filter).lean();
  if (!existing) return next();

  for (const [pathName, schemaType] of Object.entries(EnrollmentFeeSchema.paths)) {
    if (!schemaType.options?.immutable) continue;
    const prevVal = existing[pathName];
    const hasNew = Object.prototype.hasOwnProperty.call(replacement, pathName);
    const nextVal = replacement[pathName];
    const prevStr = prevVal instanceof Date ? prevVal.toISOString() : String(prevVal ?? '');
    const nextStr = nextVal instanceof Date ? nextVal.toISOString() : String(nextVal ?? '');
    if (!hasNew || prevStr !== nextStr) {
      return next(new Error(`Immutable EnrollmentFee field "${pathName}" cannot be modified or removed via replaceOne.`));
    }
  }
  return next();
});

export const EnrollmentFee =
  mongoose.models.EnrollmentFee || mongoose.model('EnrollmentFee', EnrollmentFeeSchema);
export default EnrollmentFee;
