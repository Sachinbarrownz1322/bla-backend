import path from 'path';
import multer from 'multer';

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(file.mimetype)) {
      const error = new Error('Only JPEG, PNG, and WebP profile images are allowed');
      error.status = 400;
      return cb(error);
    }
    return cb(null, true);
  },
});

export function handleProfilePhotoUpload(req, res, next) {
  upload.single('photo')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        message: 'Profile images must be 3 MB or smaller',
      });
    }
    return res.status(err.status || 400).json({
      success: false,
      message: err.message || 'Profile image upload failed',
    });
  });
}
