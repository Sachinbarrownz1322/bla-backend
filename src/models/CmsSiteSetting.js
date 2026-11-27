import mongoose from "mongoose";

const CmsSiteSettingSchema = new mongoose.Schema(
  {
    key: { type: String, default: "global", unique: true, trim: true },
    siteLogo: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    siteLogoUrl: { type: String, default: "/images/newlogo.png", trim: true },
    faviconUrl: { type: String, default: "/favicon.ico", trim: true },
    phone: { type: String, default: "+91 9076760009", trim: true },
    whatsapp: { type: String, default: "+91 9076760009", trim: true },
    supportEmail: { type: String, default: "support@barrownz.com", trim: true },
    address: { type: String, default: "2/90, Vastu Khand Gomti Nagar Lucknow 226010", trim: true },
    openingHours: { type: String, default: "Mon - Sat: 9:00 AM - 7:00 PM", trim: true },
    marqueeNotice: {
      type: String,
      default: "Summer Training 2026 Registration Open • Boost your skills with our expert-led training. Learn fast, grow faster.",
      trim: true,
    },
    socials: {
      facebook: { type: String, default: "", trim: true },
      youtube: { type: String, default: "", trim: true },
      instagram: { type: String, default: "", trim: true },
      linkedin: { type: String, default: "", trim: true },
    },
    footerAbout: {
      type: String,
      default:
        "Barrownz Learning Academy is Lucknow's leading ISO 9001:2015 certified practical IT & Digital Marketing training institute.",
      trim: true,
    },
    copyrightText: {
      type: String,
      default: "© 2026 Barrownz Learning Academy. All Rights Reserved.",
      trim: true,
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, collection: "cms_site_settings" }
);

export const CmsSiteSetting =
  mongoose.models.CmsSiteSetting || mongoose.model("CmsSiteSetting", CmsSiteSettingSchema);
export default CmsSiteSetting;
