import { z } from 'zod';
import { MediaAsset } from '../models/MediaAsset.js';
import {
  validateAndDecodeBase64,
  saveToStorage,
  removeFromStorage,
} from '../utils/storageAdapter.js';
import { logAudit } from '../utils/auditLogger.js';

export const uploadMediaSchema = z.object({
  originalName: z.string().trim().min(1).max(200),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']),
  base64Data: z.string().min(10),
  altText: z.string().trim().max(300).optional().default(''),
  folder: z.string().trim().max(40).optional().default('cms'),
});

export const updateMediaMetaSchema = z.object({
  altText: z.string().trim().max(300),
});

export async function listMedia(req, res, next) {
  try {
    const { search, mimeType, page = 1, limit = 30 } = req.query;
    const filter = { isDeleted: false };
    if (mimeType) filter.mimeType = mimeType;
    if (search) {
      const regex = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ originalName: regex }, { altText: regex }];
    }

    const skip = (Math.max(1, Number(page)) - 1) * Math.min(100, Number(limit));
    const [items, total] = await Promise.all([
      MediaAsset.find(filter)
        .populate('uploadedBy', 'name roleName')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Math.min(100, Number(limit)))
        .lean(),
      MediaAsset.countDocuments(filter),
    ]);

    return res.status(200).json({ success: true, total, items });
  } catch (err) {
    return next(err);
  }
}

export async function uploadMedia(req, res, next) {
  try {
    const { originalName, mimeType, base64Data, altText, folder } = req.body;
    const { buffer, safeExt } = validateAndDecodeBase64({ originalName, mimeType, base64Data });
    const stored = await saveToStorage({ buffer, safeExt, folder });

    const asset = await MediaAsset.create({
      filename: stored.filename,
      originalName,
      mimeType,
      sizeBytes: stored.sizeBytes,
      storageDriver: stored.storageDriver,
      storageKey: stored.storageKey,
      url: stored.url,
      fileData: buffer,
      altText: altText || originalName,
      folder,
      uploadedBy: req.user.id,
    });

    const responseAsset = asset.toObject();
    delete responseAsset.fileData;

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'CMS_MEDIA_UPLOADED',
      targetCollection: 'cms_media_assets',
      targetId: asset._id,
      details: { originalName, mimeType, sizeBytes: stored.sizeBytes },
    });

    return res.status(201).json({
      success: true,
      message: 'Media uploaded successfully',
      asset: responseAsset,
    });
  } catch (err) {
    return next(err);
  }
}

export async function replaceMedia(req, res, next) {
  try {
    const asset = await MediaAsset.findOne({ _id: req.params.id, isDeleted: false });
    if (!asset) {
      return res.status(404).json({ success: false, message: 'Media asset not found' });
    }

    const { originalName, mimeType, base64Data, altText } = req.body;
    const { buffer, safeExt } = validateAndDecodeBase64({ originalName, mimeType, base64Data });
    const oldKey = asset.storageKey;
    const stored = await saveToStorage({ buffer, safeExt, folder: asset.folder });

    asset.filename = stored.filename;
    asset.originalName = originalName;
    asset.mimeType = mimeType;
    asset.sizeBytes = stored.sizeBytes;
    asset.storageKey = stored.storageKey;
    asset.url = stored.url;
    asset.fileData = buffer;
    if (altText !== undefined) asset.altText = altText;
    await asset.save();

    const responseAsset = asset.toObject();
    delete responseAsset.fileData;

    await removeFromStorage(oldKey);

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'CMS_MEDIA_REPLACED',
      targetCollection: 'cms_media_assets',
      targetId: asset._id,
      details: { originalName, newUrl: asset.url },
    });

    return res.status(200).json({
      success: true,
      message: 'Media replaced successfully',
      asset: responseAsset,
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateMediaMeta(req, res, next) {
  try {
    const asset = await MediaAsset.findOneAndUpdate(
      { _id: req.params.id, isDeleted: false },
      { $set: { altText: req.body.altText } },
      { returnDocument: 'after' }
    );
    if (!asset) {
      return res.status(404).json({ success: false, message: 'Media asset not found' });
    }
    return res.status(200).json({ success: true, asset });
  } catch (err) {
    return next(err);
  }
}

export async function deleteMedia(req, res, next) {
  try {
    const asset = await MediaAsset.findOne({ _id: req.params.id, isDeleted: false });
    if (!asset) {
      return res.status(404).json({ success: false, message: 'Media asset not found' });
    }

    if (asset.usedIn && asset.usedIn.length > 0 && req.query.force !== 'true') {
      return res.status(409).json({
        success: false,
        message: `Cannot delete media: currently used in ${asset.usedIn.length} CMS item(s).`,
        usedIn: asset.usedIn,
      });
    }

    asset.isDeleted = true;
    asset.deletedAt = new Date();
    await asset.save();
    await removeFromStorage(asset.storageKey);

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'CMS_MEDIA_DELETED',
      targetCollection: 'cms_media_assets',
      targetId: asset._id,
      details: { originalName: asset.originalName },
    });

    return res.status(200).json({ success: true, message: 'Media deleted successfully' });
  } catch (err) {
    return next(err);
  }
}
