import mongoose from 'mongoose';
import { DEFAULT_CERTIFICATE_TEMPLATES } from '../utils/certificateTemplates.js';

const CertificateSettingsSchema = new mongoose.Schema({
  key: { type: String, default: 'global', unique: true },
  manualStudentCertificateEnabled: { type: Boolean, default: false },
  manualModeUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  manualModeUpdatedAt: { type: Date, default: null },
  templateConfig: { type: mongoose.Schema.Types.Mixed, default: null },
  templateConfigs: { type: mongoose.Schema.Types.Mixed, default: () => DEFAULT_CERTIFICATE_TEMPLATES },
  templateVersion: { type: Number, default: 1 },
  templateVersions: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  templateUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  templateUpdatedAt: { type: Date, default: null },
}, { timestamps: true, collection: 'certificate_settings' });

export const CertificateSettings = mongoose.models.CertificateSettings || mongoose.model('CertificateSettings', CertificateSettingsSchema);
export default CertificateSettings;
