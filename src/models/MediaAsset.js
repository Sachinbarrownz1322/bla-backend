import mongoose from "mongoose";

const MediaUsageSchema = new mongoose.Schema(
  {
    collectionName: { type: String, required: true, trim: true },
    documentId: { type: mongoose.Schema.Types.ObjectId, required: true },
    field: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const MediaAssetSchema = new mongoose.Schema(
  {
    filename: { type: String, required: true, trim: true },
    originalName: { type: String, required: true, trim: true },
    mimeType: {
      type: String,
      required: true,
      enum: ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"],
    },
    sizeBytes: { type: Number, required: true, min: 1 },
    storageDriver: {
      type: String,
      enum: ["local", "s3", "cloudinary"],
      default: "local",
    },
    storageKey: { type: String, required: true, trim: true },
    url: { type: String, required: true, trim: true },
    fileData: { type: Buffer, default: null, select: false },
    altText: { type: String, default: "", trim: true },
    folder: { type: String, default: "cms", trim: true },
    usedIn: { type: [MediaUsageSchema], default: [] },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "cms_media_assets" }
);

MediaAssetSchema.index({ createdAt: -1 });
MediaAssetSchema.index({ mimeType: 1, isDeleted: 1 });

export const MediaAsset =
  mongoose.models.MediaAsset || mongoose.model("MediaAsset", MediaAssetSchema);
export default MediaAsset;
