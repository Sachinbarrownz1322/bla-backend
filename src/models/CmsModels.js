import mongoose from "mongoose";

const baseCmsFields = {
  order: { type: Number, default: 0, index: true },
  status: { type: String, enum: ["DRAFT", "PUBLISHED"], default: "DRAFT", index: true },
  isActive: { type: Boolean, default: true, index: true },
  isDeleted: { type: Boolean, default: false, index: true },
  deletedAt: { type: Date, default: null },
  publishedAt: { type: Date, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
};

// A. Home Hero Slides
const CmsHeroSlideSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    subtitle: { type: String, default: "", trim: true },
    description: { type: String, default: "", trim: true },
    desktopImage: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    desktopImageUrl: { type: String, required: true, trim: true },
    mobileImage: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    mobileImageUrl: { type: String, default: "", trim: true },
    altText: { type: String, default: "", trim: true },
    imagePosition: { type: String, default: "center", trim: true },
    ctaText: { type: String, default: "", trim: true },
    ctaUrl: { type: String, default: "", trim: true },
    ...baseCmsFields,
  },
  { timestamps: true, collection: "cms_hero_slides" }
);

// B. Home Cards & Course Promotions
const CmsPromoCardSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    category: { type: String, default: "Upcoming Batch", trim: true },
    image: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    imageUrl: { type: String, required: true, trim: true },
    linkedCourse: { type: mongoose.Schema.Types.ObjectId, ref: "Course", default: null },
    duration: { type: String, default: "", trim: true },
    mode: { type: String, default: "Classroom / Hybrid", trim: true },
    seatsLabel: { type: String, default: "", trim: true },
    badge: { type: String, default: "", trim: true },
    ctaText: { type: String, default: "Enroll Now", trim: true },
    destinationUrl: { type: String, default: "/RegisterForEnrollment", trim: true },
    ...baseCmsFields,
  },
  { timestamps: true, collection: "cms_promo_cards" }
);

// C. Gallery Categories & Items
const CmsGalleryCategorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    section: {
      type: String,
      enum: ["CAMPUS_LABS", "SEMINARS_EVENTS", "PROJECTS_AWARDS"],
      default: "CAMPUS_LABS",
    },
    ...baseCmsFields,
  },
  { timestamps: true, collection: "cms_gallery_categories" }
);

const CmsGalleryItemSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    caption: { type: String, default: "", trim: true },
    description: { type: String, default: "", trim: true },
    altText: { type: String, default: "", trim: true },
    location: { type: String, default: "Gomti Nagar Campus, Lucknow", trim: true },
    category: { type: mongoose.Schema.Types.ObjectId, ref: "CmsGalleryCategory", default: null },
    categoryName: { type: String, default: "Classroom Labs", trim: true },
    section: {
      type: String,
      enum: ["CAMPUS_LABS", "SEMINARS_EVENTS", "PROJECTS_AWARDS"],
      default: "CAMPUS_LABS",
    },
    media: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    imageUrl: { type: String, required: true, trim: true },
    uploadDate: { type: Date, default: Date.now },
    ...baseCmsFields,
  },
  { timestamps: true, collection: "cms_gallery_items" }
);

// D. MOUs & College Tie-ups
const CmsMouSchema = new mongoose.Schema(
  {
    collegeName: { type: String, required: true, trim: true },
    partnerType: { type: String, default: "Academic & Placement Alliance", trim: true },
    location: { type: String, default: "", trim: true },
    signingDate: { type: Date, default: null },
    description: { type: String, default: "", trim: true },
    logo: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    logoUrl: { type: String, default: "", trim: true },
    mouMedia: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    mouImageUrl: { type: String, default: "", trim: true },
    ...baseCmsFields,
  },
  { timestamps: true, collection: "cms_mous" }
);

// E. Placements
const CmsPlacementSchema = new mongoose.Schema(
  {
    studentName: { type: String, required: true, trim: true },
    studentPhoto: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    studentPhotoUrl: { type: String, default: "", trim: true },
    companyName: { type: String, required: true, trim: true },
    companyLogo: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    companyLogoUrl: { type: String, default: "", trim: true },
    designation: { type: String, required: true, trim: true },
    packageText: { type: String, default: "", trim: true },
    placementYear: { type: Number, default: () => new Date().getFullYear() },
    category: { type: String, default: "Software", trim: true },
    badge: { type: String, default: "Placement", trim: true },
    description: { type: String, default: "", trim: true },
    ...baseCmsFields,
  },
  { timestamps: true, collection: "cms_placements" }
);

// F. Team & Faculty
const CmsTeamMemberSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    designation: { type: String, required: true, trim: true },
    qualification: { type: String, default: "", trim: true },
    experience: { type: String, default: "", trim: true },
    bio: { type: String, default: "", trim: true },
    badge: { type: String, default: "Faculty", trim: true },
    skills: { type: [String], default: [] },
    profileImage: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    profileImageUrl: { type: String, default: "", trim: true },
    socialLinks: {
      linkedin: { type: String, default: "", trim: true },
      github: { type: String, default: "", trim: true },
    },
    isLeadership: { type: Boolean, default: false },
    ...baseCmsFields,
  },
  { timestamps: true, collection: "cms_team_members" }
);

// G. Testimonials & Campus Reviews
const CmsTestimonialSchema = new mongoose.Schema(
  {
    studentName: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true, default: "" },
    photo: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    photoUrl: { type: String, default: "", trim: true },
    courseName: { type: String, default: "", trim: true },
    companyOrCollege: { type: String, default: "", trim: true },
    rating: { type: Number, min: 1, max: 5, default: 5 },
    review: { type: String, required: true, trim: true },
    videoUrl: { type: String, default: "", trim: true },
    reviewDate: { type: Date, default: Date.now },
    source: {
      type: String,
      enum: ["ADMIN_CMS", "WEBSITE_REVIEW"],
      default: "ADMIN_CMS",
    },
    moderationStatus: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED"],
      default: "APPROVED",
      index: true,
    },
    showOnCampusMap: { type: Boolean, default: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    ...baseCmsFields,
  },
  { timestamps: true, collection: "cms_testimonials" }
);

// I. Announcements & Banners
const CmsAnnouncementSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ["MARQUEE", "BANNER"], default: "MARQUEE" },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    bannerImage: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    bannerImageUrl: { type: String, default: "", trim: true },
    ctaText: { type: String, default: "", trim: true },
    ctaUrl: { type: String, default: "", trim: true },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    ...baseCmsFields,
  },
  { timestamps: true, collection: "cms_announcements" }
);

// J. Page Content & SEO
const CmsPageSeoSchema = new mongoose.Schema(
  {
    routePath: { type: String, required: true, unique: true, trim: true },
    pageTitle: { type: String, required: true, trim: true },
    heroHeading: { type: String, default: "", trim: true },
    heroSubheading: { type: String, default: "", trim: true },
    description: { type: String, default: "", trim: true },
    metaTitle: { type: String, default: "", trim: true },
    metaDescription: { type: String, default: "", trim: true },
    keywords: { type: String, default: "", trim: true },
    ogImage: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
    ogImageUrl: { type: String, default: "", trim: true },
    canonicalUrl: { type: String, default: "", trim: true },
    ...baseCmsFields,
  },
  { timestamps: true, collection: "cms_page_seo" }
);

export const CmsHeroSlide = mongoose.models.CmsHeroSlide || mongoose.model("CmsHeroSlide", CmsHeroSlideSchema);
export const CmsPromoCard = mongoose.models.CmsPromoCard || mongoose.model("CmsPromoCard", CmsPromoCardSchema);
export const CmsGalleryCategory = mongoose.models.CmsGalleryCategory || mongoose.model("CmsGalleryCategory", CmsGalleryCategorySchema);
export const CmsGalleryItem = mongoose.models.CmsGalleryItem || mongoose.model("CmsGalleryItem", CmsGalleryItemSchema);
export const CmsMou = mongoose.models.CmsMou || mongoose.model("CmsMou", CmsMouSchema);
export const CmsPlacement = mongoose.models.CmsPlacement || mongoose.model("CmsPlacement", CmsPlacementSchema);
export const CmsTeamMember = mongoose.models.CmsTeamMember || mongoose.model("CmsTeamMember", CmsTeamMemberSchema);
export const CmsTestimonial = mongoose.models.CmsTestimonial || mongoose.model("CmsTestimonial", CmsTestimonialSchema);
export const CmsAnnouncement = mongoose.models.CmsAnnouncement || mongoose.model("CmsAnnouncement", CmsAnnouncementSchema);
export const CmsPageSeo = mongoose.models.CmsPageSeo || mongoose.model("CmsPageSeo", CmsPageSeoSchema);

const CmsSectionContentSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

export const CmsSectionContent =
  mongoose.models.CmsSectionContent || mongoose.model("CmsSectionContent", CmsSectionContentSchema);
