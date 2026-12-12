import mongoose from "mongoose";

const UserSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "User name is required"],
      trim: true,
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Please provide a valid email address"],
    },
    phone: {
      type: String,
      required: [true, "Phone number is required"],
      unique: true,
      trim: true,
      match: [/^(?:\+91|91|0)?[6-9]\d{9}$/, "Please provide a valid 10-digit Indian phone number"],
    },
    profilePhotoUrl: {
      type: String,
      default: "",
      trim: true,
    },
    passwordHash: {
      type: String,
      required: [true, "Password hash is required"],
      select: false, // Hidden by default from queries
    },
    role: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Role",
      required: true,
    },
    roleName: {
      type: String,
      enum: ["SUPER_ADMIN", "ADMIN", "HR", "TRAINER", "STUDENT"],
      default: "STUDENT",
      index: true,
    },
    employeeId: {
      type: String,
      trim: true,
      default: "",
    },
    department: {
      type: String,
      trim: true,
      default: "",
    },
    otrProfile: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "OTRProfile",
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    isPhoneVerified: {
      type: Boolean,
      default: false,
    },
    manualPayment: {
      paymentMode: { type: String, default: '' },
      feeType: { type: String, default: 'REGISTRATION' },
      paymentStatus: { type: String, default: 'PAID' },
      amount: { type: Number, default: 0 },
      transactionId: { type: String, default: '' },
      screenshotUrl: { type: String, default: '' },
      receiptNo: { type: String, default: '' },
      recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      recordedAt: { type: Date, default: null },
    },
    studentDetails: {
      otrNumber: { type: String, default: '' },
      fatherName: { type: String, default: '' },
      college: { type: String, default: '' },
      passingYear: { type: String, default: '' },
      qualification: { type: String, default: '' },
      program: { type: String, default: '' },
      trainingMode: { type: String, default: 'CLASSROOM' },
    },
    accessEmail: {
      type: String,
      lowercase: true,
      trim: true,
      default: "",
    },
    accessEmailVerified: {
      type: Boolean,
      default: false,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    passwordChangedAt: {
      type: Date,
      default: null,
    },
    sessionVersion: {
      type: Number,
      default: 0,
      min: 0,
      select: false,
    },
    failedLoginAttempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    lockUntil: {
      type: Date,
      default: null,
    },
    registrationFeePaid: {
      type: Boolean,
      default: false,
    },
    registrationFeePaidAt: {
      type: Date,
      default: null,
    },
    registrationFeeAmount: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
    collection: "users",
  }
);

UserSchema.index({ roleName: 1, isActive: 1 });
UserSchema.index({ otrProfile: 1 }, { sparse: true });

UserSchema.pre("save", async function () {
  if (this.isModified("role") && this.role) {
    const RoleModel = mongoose.models.Role;
    if (RoleModel) {
      const roleDoc = await RoleModel.findById(this.role).select("name").lean();
      if (roleDoc?.name) {
        this.roleName = roleDoc.name;
      }
    }
  }
});

export const User = mongoose.models.User || mongoose.model("User", UserSchema);
export default User;
