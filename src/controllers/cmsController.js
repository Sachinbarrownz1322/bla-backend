import { MediaAsset } from '../models/MediaAsset.js';
import { CmsSiteSetting } from '../models/CmsSiteSetting.js';
import {
  CmsHeroSlide,
  CmsPromoCard,
  CmsGalleryCategory,
  CmsGalleryItem,
  CmsMou,
  CmsPlacement,
  CmsTeamMember,
  CmsTestimonial,
  CmsAnnouncement,
  CmsPageSeo,
} from '../models/CmsModels.js';
import { CmsCourse } from '../models/CmsCourse.js';
import { CmsJob } from '../models/CmsJob.js';
import { JobApplication } from '../models/JobApplication.js';
import crypto from 'node:crypto';
import { AuditLog } from '../models/AuditLog.js';
import { logAudit } from '../utils/auditLogger.js';

const MODULE_REGISTRY = {
  courses: {
    model: CmsCourse,
    label: 'Public Website Courses',
    searchFields: ['title', 'slug', 'category', 'shortDescription'],
    mediaPairs: [],
  },
  jobs: {
    model: CmsJob,
    label: 'Careers & Job Openings',
    searchFields: ['title', 'slug', 'department', 'location', 'shortDescription'],
    mediaPairs: [],
  },
  hero: {
    model: CmsHeroSlide,
    label: 'Home Hero Slides',
    searchFields: ['title', 'subtitle', 'description'],
    mediaPairs: [
      { idField: 'desktopImage', urlField: 'desktopImageUrl' },
      { idField: 'mobileImage', urlField: 'mobileImageUrl' },
    ],
  },
  cards: {
    model: CmsPromoCard,
    label: 'Home & Course Cards',
    searchFields: ['title', 'description', 'category', 'badge'],
    mediaPairs: [{ idField: 'image', urlField: 'imageUrl' }],
  },
  'gallery-categories': {
    model: CmsGalleryCategory,
    label: 'Gallery Categories',
    searchFields: ['name', 'slug'],
    mediaPairs: [],
  },
  gallery: {
    model: CmsGalleryItem,
    label: 'Gallery Items',
    searchFields: ['title', 'caption', 'categoryName', 'location'],
    mediaPairs: [{ idField: 'media', urlField: 'imageUrl' }],
  },
  mous: {
    model: CmsMou,
    label: 'MOUs & College Tie-ups',
    searchFields: ['collegeName', 'partnerType', 'location', 'description'],
    mediaPairs: [
      { idField: 'logo', urlField: 'logoUrl' },
      { idField: 'mouMedia', urlField: 'mouImageUrl' },
    ],
  },
  placements: {
    model: CmsPlacement,
    label: 'Placements',
    searchFields: ['studentName', 'companyName', 'designation', 'category'],
    mediaPairs: [
      { idField: 'studentPhoto', urlField: 'studentPhotoUrl' },
      { idField: 'companyLogo', urlField: 'companyLogoUrl' },
    ],
  },
  team: {
    model: CmsTeamMember,
    label: 'Team & Faculty',
    searchFields: ['name', 'designation', 'qualification', 'bio'],
    mediaPairs: [{ idField: 'profileImage', urlField: 'profileImageUrl' }],
  },
  testimonials: {
    model: CmsTestimonial,
    label: 'Testimonials',
    searchFields: ['studentName', 'courseName', 'review'],
    mediaPairs: [{ idField: 'photo', urlField: 'photoUrl' }],
  },
  announcements: {
    model: CmsAnnouncement,
    label: 'Announcements & Banners',
    searchFields: ['title', 'description', 'type'],
    mediaPairs: [{ idField: 'bannerImage', urlField: 'bannerImageUrl' }],
  },
  seo: {
    model: CmsPageSeo,
    label: 'Page Content & SEO',
    searchFields: ['routePath', 'pageTitle', 'metaTitle', 'keywords'],
    mediaPairs: [{ idField: 'ogImage', urlField: 'ogImageUrl' }],
  },
};

function getModuleConfig(moduleKey) {
  const cfg = MODULE_REGISTRY[moduleKey];
  if (!cfg) {
    const err = new Error(`Unknown CMS module: ${moduleKey}`);
    err.statusCode = 404;
    throw err;
  }
  return cfg;
}

async function syncMediaReferences(cfg, docId, payload, oldDoc = null) {
  for (const pair of cfg.mediaPairs) {
    const newMediaId = payload[pair.idField];
    const oldMediaId = oldDoc?.[pair.idField];

    if (oldMediaId && String(oldMediaId) !== String(newMediaId || '')) {
      await MediaAsset.updateOne(
        { _id: oldMediaId },
        { $pull: { usedIn: { collectionName: cfg.model.collection.collectionName, documentId: docId, field: pair.idField } } }
      );
    }

    if (newMediaId) {
      const asset = await MediaAsset.findById(newMediaId).select('url').lean();
      if (asset) {
        payload[pair.urlField] = asset.url;
        await MediaAsset.updateOne(
          { _id: newMediaId },
          {
            $addToSet: {
              usedIn: {
                collectionName: cfg.model.collection.collectionName,
                documentId: docId,
                field: pair.idField,
              },
            },
          }
        );
      }
    }
  }
}

export async function getCmsOverview(req, res, next) {
  try {
    const entries = Object.entries(MODULE_REGISTRY);
    const counts = await Promise.all(
      entries.map(async ([key, cfg]) => {
        const [total, published, draft] = await Promise.all([
          cfg.model.countDocuments({ isDeleted: false }),
          cfg.model.countDocuments({ isDeleted: false, status: 'PUBLISHED', isActive: true }),
          cfg.model.countDocuments({ isDeleted: false, status: 'DRAFT' }),
        ]);
        return { key, label: cfg.label, total, published, draft };
      })
    );

    const mediaCount = await MediaAsset.countDocuments({ isDeleted: false });

    return res.status(200).json({
      success: true,
      modules: counts,
      mediaCount,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getSiteSettings(req, res, next) {
  try {
    const savedSettings = await CmsSiteSetting.findOne({ key: 'global' }).lean();
    const settings = savedSettings || new CmsSiteSetting({ key: 'global' }).toObject();
    return res.status(200).json({ success: true, settings, configured: Boolean(savedSettings) });
  } catch (err) {
    return next(err);
  }
}

export async function updateSiteSettings(req, res, next) {
  try {
    const allowed = [
      'siteLogo',
      'siteLogoUrl',
      'faviconUrl',
      'phone',
      'whatsapp',
      'supportEmail',
      'address',
      'openingHours',
      'marqueeNotice',
      'socials',
      'footerAbout',
      'copyrightText',
    ];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    updates.updatedBy = req.user.id;

    if (updates.siteLogo) {
      const asset = await MediaAsset.findById(updates.siteLogo).select('url').lean();
      if (asset) updates.siteLogoUrl = asset.url;
    }

    const settings = await CmsSiteSetting.findOneAndUpdate(
      { key: 'global' },
      { $set: updates },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'CMS_SETTINGS_UPDATED',
      targetCollection: 'cms_site_settings',
      targetId: settings._id,
      details: { updatedFields: Object.keys(updates) },
    });

    return res.status(200).json({
      success: true,
      message: 'Website settings updated successfully',
      settings,
    });
  } catch (err) {
    return next(err);
  }
}

export async function listCmsItems(req, res, next) {
  try {
    const cfg = getModuleConfig(req.params.module);
    const { search, status, includeDeleted } = req.query;

    const filter = {};
    if (includeDeleted === 'true' && req.user.roleName === 'SUPER_ADMIN') {
      filter.isDeleted = true;
    } else {
      filter.isDeleted = false;
    }

    if (status && ['DRAFT', 'PUBLISHED'].includes(String(status).toUpperCase())) {
      filter.status = String(status).toUpperCase();
    }

    if (search && cfg.searchFields.length > 0) {
      const regex = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = cfg.searchFields.map((f) => ({ [f]: regex }));
    }

    let query = cfg.model.find(filter).sort({ order: 1, createdAt: -1 });
    for (const pair of cfg.mediaPairs) {
      query = query.populate(pair.idField, 'url altText originalName');
    }

    const items = await query.lean();

    // Ensure populated MediaAsset URL overrides stale URL if media was replaced
    const normalized = items.map((item) => {
      const copy = { ...item };
      for (const pair of cfg.mediaPairs) {
        if (copy[pair.idField]?.url) {
          copy[pair.urlField] = copy[pair.idField].url;
        }
      }
      return copy;
    });

    return res.status(200).json({ success: true, items: normalized });
  } catch (err) {
    return next(err);
  }
}

export async function createCmsItem(req, res, next) {
  try {
    const cfg = getModuleConfig(req.params.module);
    const payload = { ...req.body, createdBy: req.user.id, updatedBy: req.user.id };
    if (payload.status === 'PUBLISHED') payload.publishedAt = new Date();

    const doc = new cfg.model(payload);
    await syncMediaReferences(cfg, doc._id, payload);
    doc.set(payload);
    await doc.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: `CMS_${req.params.module.toUpperCase()}_CREATED`,
      targetCollection: cfg.model.collection.collectionName,
      targetId: doc._id,
      details: { status: doc.status },
    });

    return res.status(201).json({
      success: true,
      message: `${cfg.label} item created`,
      item: doc,
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateCmsItem(req, res, next) {
  try {
    const cfg = getModuleConfig(req.params.module);
    const doc = await cfg.model.findOne({ _id: req.params.id, isDeleted: false });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'CMS item not found' });
    }

    const payload = { ...req.body, updatedBy: req.user.id };
    if (payload.status === 'PUBLISHED' && doc.status !== 'PUBLISHED') {
      payload.publishedAt = new Date();
    }
    if (req.params.module === 'testimonials' && payload.status) {
      payload.moderationStatus = payload.status === 'PUBLISHED' ? 'APPROVED' : 'PENDING';
    }

    await syncMediaReferences(cfg, doc._id, payload, doc);
    doc.set(payload);
    await doc.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: `CMS_${req.params.module.toUpperCase()}_UPDATED`,
      targetCollection: cfg.model.collection.collectionName,
      targetId: doc._id,
      details: { status: doc.status },
    });

    return res.status(200).json({
      success: true,
      message: `${cfg.label} item updated`,
      item: doc,
    });
  } catch (err) {
    return next(err);
  }
}

export async function togglePublishCmsItem(req, res, next) {
  try {
    const cfg = getModuleConfig(req.params.module);
    const doc = await cfg.model.findOne({ _id: req.params.id, isDeleted: false });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'CMS item not found' });
    }

    const nextStatus = req.body.status || (doc.status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED');
    const updates = { status: nextStatus, updatedBy: req.user.id };
    if (nextStatus === 'PUBLISHED') updates.publishedAt = new Date();
    if (req.params.module === 'testimonials') {
      updates.moderationStatus = nextStatus === 'PUBLISHED' ? 'APPROVED' : 'PENDING';
    }
    await cfg.model.updateOne({ _id: doc._id }, { $set: updates });

    try {
      await logAudit({
        req,
        actor: req.user.id,
        actorEmail: req.user.email,
        role: req.user.roleName,
        action: `CMS_${req.params.module.toUpperCase()}_${nextStatus}`,
        targetCollection: cfg.model.collection.collectionName,
        targetId: doc._id,
      });
    } catch {
      // non-fatal audit log
    }

    return res.status(200).json({
      success: true,
      message: `Item marked as ${nextStatus}`,
      item: doc,
    });
  } catch (err) {
    return next(err);
  }
}

export async function softDeleteCmsItem(req, res, next) {
  try {
    const cfg = getModuleConfig(req.params.module);
    const doc = await cfg.model.findOne({ _id: req.params.id, isDeleted: false });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'CMS item not found' });
    }

    await cfg.model.updateOne(
      { _id: doc._id },
      { $set: { isDeleted: true, deletedAt: new Date(), updatedBy: req.user.id } }
    );

    try {
      await logAudit({
        req,
        actor: req.user.id,
        actorEmail: req.user.email,
        role: req.user.roleName,
        action: `CMS_${req.params.module.toUpperCase()}_DELETED`,
        targetCollection: cfg.model.collection.collectionName,
        targetId: doc._id,
      });
    } catch {
      // non-fatal audit log
    }

    return res.status(200).json({ success: true, message: 'Item moved to trash' });
  } catch (err) {
    return next(err);
  }
}

export async function restoreCmsItem(req, res, next) {
  try {
    const cfg = getModuleConfig(req.params.module);
    const doc = await cfg.model.findOne({ _id: req.params.id, isDeleted: true });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Deleted CMS item not found' });
    }

    doc.isDeleted = false;
    doc.deletedAt = null;
    doc.updatedBy = req.user.id;
    await doc.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: `CMS_${req.params.module.toUpperCase()}_RESTORED`,
      targetCollection: cfg.model.collection.collectionName,
      targetId: doc._id,
    });

    return res.status(200).json({ success: true, message: 'Item restored', item: doc });
  } catch (err) {
    return next(err);
  }
}

export async function listCmsAuditLogs(req, res, next) {
  try {
    const logs = await AuditLog.find({ action: { $regex: /^CMS_/ } })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return res.status(200).json({ success: true, logs });
  } catch (err) {
    return next(err);
  }
}

// ─── PUBLIC READ-ONLY ENDPOINTS (STRICTLY PUBLISHED & ACTIVE) ───

const PUBLIC_FILTER = { isDeleted: false, status: 'PUBLISHED', isActive: true };

async function fetchPublishedWithMedia(cfg, extraFilter = {}) {
  let q = cfg.model.find({ ...PUBLIC_FILTER, ...extraFilter }).sort({ order: 1, createdAt: -1 });
  for (const pair of cfg.mediaPairs) {
    q = q.populate(pair.idField, 'url altText');
  }
  const items = await q.lean();
  return items.map((item) => {
    const copy = { ...item };
    for (const pair of cfg.mediaPairs) {
      if (copy[pair.idField]?.url) copy[pair.urlField] = copy[pair.idField].url;
    }
    return copy;
  });
}

export async function getPublicCmsBootstrap(req, res, next) {
  try {
    const now = new Date();
    const [settings, heroSlides, promoCards, placements, announcements] = await Promise.all([
      CmsSiteSetting.findOne({ key: 'global' }).lean(),
      fetchPublishedWithMedia(MODULE_REGISTRY.hero),
      fetchPublishedWithMedia(MODULE_REGISTRY.cards),
      fetchPublishedWithMedia(MODULE_REGISTRY.placements),
      fetchPublishedWithMedia(MODULE_REGISTRY.announcements, {
        $and: [
          { $or: [{ startDate: null }, { startDate: { $lte: now } }] },
          { $or: [{ endDate: null }, { endDate: { $gte: now } }] },
        ],
      }),
    ]);

    return res.status(200).json({
      success: true,
      settings: settings || null,
      heroSlides,
      promoCards,
      placements,
      announcements,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicGallery(req, res, next) {
  try {
    const filter = req.query.section ? { section: String(req.query.section).toUpperCase() } : {};
    const [categories, items] = await Promise.all([
      CmsGalleryCategory.find({ ...PUBLIC_FILTER, ...filter }).sort({ order: 1 }).lean(),
      fetchPublishedWithMedia(MODULE_REGISTRY.gallery, filter),
    ]);
    return res.status(200).json({ success: true, categories, items });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicMous(req, res, next) {
  try {
    const mous = await fetchPublishedWithMedia(MODULE_REGISTRY.mous);
    return res.status(200).json({ success: true, mous });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicPlacements(req, res, next) {
  try {
    const placements = await fetchPublishedWithMedia(MODULE_REGISTRY.placements);
    return res.status(200).json({ success: true, placements });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicTeam(req, res, next) {
  try {
    const team = await fetchPublishedWithMedia(MODULE_REGISTRY.team);
    return res.status(200).json({ success: true, team });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicTestimonials(req, res, next) {
  try {
    const testimonials = await fetchPublishedWithMedia(MODULE_REGISTRY.testimonials, {
      $or: [
        { moderationStatus: 'APPROVED' },
        { moderationStatus: { $exists: false } },
        { moderationStatus: null },
      ],
    });
    return res.status(200).json({ success: true, testimonials });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicPageSeo(req, res, next) {
  try {
    const routePath = String(req.query.route || '/').trim();
    const seo = await CmsPageSeo.findOne({ ...PUBLIC_FILTER, routePath })
      .populate('ogImage', 'url')
      .lean();
    if (seo?.ogImage?.url) seo.ogImageUrl = seo.ogImage.url;
    return res.status(200).json({ success: true, seo: seo || null });
  } catch (err) {
    return next(err);
  }
}


export async function getPublicCmsCourses(req, res, next) {
  try {
    const filter = { status: 'PUBLISHED', isDeleted: { $ne: true } };
    if (req.query.category) filter.category = String(req.query.category).trim();
    if (req.query.featured === 'true') filter.isFeatured = true;
    const courses = await CmsCourse.find(filter)
      .select('-createdBy -updatedBy -isDeleted -deletedAt')
      .sort({ displayOrder: 1, createdAt: -1 })
      .lean();
    return res.json({ success: true, courses });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicCmsCourseBySlug(req, res, next) {
  try {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const course = await CmsCourse.findOne({
      slug,
      status: 'PUBLISHED',
      isDeleted: { $ne: true },
    })
      .select('-createdBy -updatedBy -isDeleted -deletedAt')
      .lean();
    if (!course) {
      return res.status(404).json({ success: false, message: 'Course not found' });
    }
    return res.json({ success: true, course });
  } catch (err) {
    return next(err);
  }
}


export async function getPublicCareersJobs(req, res, next) {
  try {
    const filter = { status: 'PUBLISHED', isDeleted: { $ne: true } };
    if (req.query.department) filter.department = String(req.query.department).trim();
    if (req.query.location) filter.location = new RegExp(String(req.query.location).trim(), 'i');
    if (req.query.type) filter.employmentType = String(req.query.type).trim();
    if (req.query.search) {
      const q = String(req.query.search).trim();
      filter.$or = [
        { title: new RegExp(q, 'i') },
        { shortDescription: new RegExp(q, 'i') },
        { department: new RegExp(q, 'i') },
      ];
    }
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const [jobs, total] = await Promise.all([
      CmsJob.find(filter)
        .select('-createdBy -updatedBy -isDeleted -deletedAt -lastSyncError -syncStatus -externalJobId')
        .sort({ isFeatured: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      CmsJob.countDocuments(filter),
    ]);

    return res.json({ success: true, jobs, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicCareersJobBySlug(req, res, next) {
  try {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const job = await CmsJob.findOne({ slug, status: 'PUBLISHED', isDeleted: { $ne: true } })
      .select('-createdBy -updatedBy -isDeleted -deletedAt -lastSyncError -syncStatus -externalJobId')
      .lean();
    if (!job) {
      return res.status(404).json({ success: false, message: 'Job not found' });
    }
    return res.json({ success: true, job });
  } catch (err) {
    return next(err);
  }
}

export async function submitJobApplication(req, res, next) {
  try {
    const { jobId, applicantName, email, phone, currentLocation, experience, coverLetter, consentGiven } = req.body || {};
    if (!jobId || !applicantName?.trim() || !email?.trim() || !phone?.trim()) {
      return res.status(400).json({ success: false, message: 'Name, email, phone, and job are required.' });
    }
    if (!consentGiven) {
      return res.status(400).json({ success: false, message: 'Privacy consent is required.' });
    }
    const job = await CmsJob.findOne({ _id: jobId, status: 'PUBLISHED', isDeleted: { $ne: true } }).lean();
    if (!job) {
      return res.status(404).json({ success: false, message: 'Job is no longer accepting applications.' });
    }
    const existing = await JobApplication.findOne({ job: job._id, email: email.trim().toLowerCase() }).lean();
    if (existing) {
      return res.status(409).json({ success: false, message: 'You have already applied for this position.' });
    }
    const appDoc = await JobApplication.create({
      job: job._id,
      jobTitle: job.title,
      applicantName: applicantName.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      currentLocation: String(currentLocation || '').trim(),
      experience: String(experience || '').trim(),
      coverLetter: String(coverLetter || '').trim(),
      consentGiven: true,
    });
    return res.status(201).json({ success: true, message: 'Application submitted successfully.', applicationId: appDoc._id });
  } catch (err) {
    return next(err);
  }
}

export async function handleErpJobWebhook(req, res, next) {
  try {
    const secret = process.env.ERP_WEBHOOK_SECRET;
    if (!secret) {
      return res.status(503).json({ success: false, message: 'ERP webhook secret not configured.' });
    }
    const sig = String(req.headers['x-erp-signature'] || '');
    const expected = crypto.createHmac('sha256', secret).update(JSON.stringify(req.body || {})).digest('hex');
    if (!sig || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return res.status(401).json({ success: false, message: 'Invalid ERP webhook signature.' });
    }
    const { externalJobId, action = 'upsert', title, department, location, employmentType, workplaceMode, experienceRange, shortDescription, description, status } = req.body || {};
    if (!externalJobId) {
      return res.status(400).json({ success: false, message: 'externalJobId is required.' });
    }
    if (action === 'delete' || status === 'ARCHIVED') {
      await CmsJob.findOneAndUpdate({ externalJobId }, { status: 'ARCHIVED', lastSyncedAt: new Date(), syncStatus: 'SYNCED' });
      return res.json({ success: true, message: 'ERP job archived.' });
    }
    const slugBase = String(title || externalJobId).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const doc = await CmsJob.findOneAndUpdate(
      { externalJobId },
      {
        $set: {
          title: title || 'Open Position',
          slug: `${slugBase}-${String(externalJobId).toLowerCase().slice(-6)}`,
          department: department || 'General',
          location: location || 'Lucknow',
          employmentType: employmentType || 'Full-Time',
          workplaceMode: workplaceMode || 'On-site',
          experienceRange: experienceRange || '0-2 Years',
          shortDescription: shortDescription || '',
          description: description || '',
          status: ['DRAFT', 'PUBLISHED', 'CLOSED', 'ARCHIVED'].includes(status) ? status : 'PUBLISHED',
          source: 'EXTERNAL_ERP',
          externalJobId,
          externalStatus: status || 'PUBLISHED',
          lastSyncedAt: new Date(),
          syncStatus: 'SYNCED',
          lastSyncError: '',
        },
      },
      { upsert: true, new: true }
    );
    return res.json({ success: true, jobId: doc._id });
  } catch (err) {
    return next(err);
  }
}
