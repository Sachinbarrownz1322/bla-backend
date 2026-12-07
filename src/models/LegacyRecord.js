import mongoose from 'mongoose';

const LegacyRecordSchema = new mongoose.Schema(
  {
    sourceFile: { type: String, required: true, trim: true, index: true },
    sourceTable: { type: String, required: true, trim: true, index: true },
    rowNumber: { type: Number, required: true },
    rawPayload: { type: mongoose.Schema.Types.Mixed, default: {} },
    searchText: { type: String, default: '', index: true },
  },
  { timestamps: true }
);

LegacyRecordSchema.index({ sourceFile: 1, rowNumber: 1 }, { unique: true });

export const LegacyRecord =
  mongoose.models.LegacyRecord || mongoose.model('LegacyRecord', LegacyRecordSchema);
