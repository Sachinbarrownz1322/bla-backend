import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_ROOT = path.resolve(__dirname, '../../uploads');

const ALLOWED_MIME_EXT = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/gif': ['.gif'],
  'application/pdf': ['.pdf'],
};

const MAX_BYTES = 5 * 1024 * 1024; // 5MB

export function validateAndDecodeBase64({ originalName, mimeType, base64Data }) {
  if (!ALLOWED_MIME_EXT[mimeType]) {
    const err = new Error('Unsupported file type. Allowed: JPG, PNG, WEBP, GIF, PDF.');
    err.statusCode = 400;
    throw err;
  }

  const ext = path.extname(String(originalName || '')).toLowerCase();
  const validExts = ALLOWED_MIME_EXT[mimeType];
  const safeExt = validExts.includes(ext) ? ext : validExts[0];

  const cleanBase64 = String(base64Data || '').replace(/^data:[^;]+;base64,/, '');
  if (!cleanBase64) {
    const err = new Error('File data is required.');
    err.statusCode = 400;
    throw err;
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_BYTES) {
    const err = new Error('File size must be between 1 byte and 5MB.');
    err.statusCode = 400;
    throw err;
  }

  return { buffer, safeExt };
}

export async function saveToStorage({ buffer, safeExt, folder = 'cms' }) {
  const safeFolder = String(folder).replace(/[^a-zA-Z0-9_-]/g, '') || 'cms';
  const now = new Date();
  const monthDir = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const filename = `${crypto.randomUUID()}${safeExt}`;
  const relativeKey = `${safeFolder}/${monthDir}/${filename}`;
  const fullPath = path.join(UPLOADS_ROOT, safeFolder, monthDir, filename);

  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, buffer);

  const apiBase = (process.env.PUBLIC_BACKEND_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/$/, '');
  return {
    storageDriver: 'local',
    filename,
    storageKey: relativeKey,
    url: `${apiBase}/uploads/${relativeKey}`,
    sizeBytes: buffer.length,
  };
}

export async function removeFromStorage(storageKey) {
  if (!storageKey) return;
  const safePath = path.resolve(UPLOADS_ROOT, storageKey);
  if (!safePath.startsWith(UPLOADS_ROOT)) return;
  try {
    await fs.unlink(safePath);
  } catch {
    // ignore if already missing
  }
}
