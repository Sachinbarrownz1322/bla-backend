import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import connectDB from './config/db.js';
import * as models from './models/index.js';
import authRoutes from './routes/authRoutes.js';
import accountRoutes from './routes/accountRoutes.js';
import otrRoutes from './routes/otrRoutes.js';
import feeRoutes from './routes/feeRoutes.js';
import lmsRoutes from './routes/lmsRoutes.js';
import supportRoutes from './routes/supportRoutes.js';
import { verifyEnrollmentRazorpayWebhook } from './controllers/feeController.js';
import publicRoutes from './routes/publicRoutes.js';
import publicAssessmentRoutes from './routes/publicAssessmentRoutes.js';
import courseRoutes from './routes/courseRoutes.js';
import registrationRoutes from './routes/registrationRoutes.js';
import batchRoutes from './routes/batchRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import trainerRoutes from './routes/trainerRoutes.js';
import studentRoutes from './routes/studentRoutes.js';
import attendanceRoutes from './routes/attendanceRoutes.js';
import assessmentRoutes from './routes/assessmentRoutes.js';
import certificateRoutes from './routes/certificateRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import cmsRoutes from './routes/cmsRoutes.js';
import inquiryRoutes from './routes/inquiryRoutes.js';
import careerApplicationRoutes from './routes/careerApplicationRoutes.js';
import { MediaAsset } from './models/MediaAsset.js';
import { User } from './models/User.js';
import { authenticate } from './middleware/auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const app = express();
const PORT = process.env.PORT || 5000;

// Production is served behind one trusted ingress proxy (Render or Nginx).
app.set('trust proxy', 1);

const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://localhost:3001')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Allow non-browser tools (curl, Postman, server-to-server) without an Origin header
      if (!origin) {
        return callback(null, true);
      }
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      const err = new Error('Not allowed by CORS');
      err.statusCode = 403;
      return callback(err);
    },
    credentials: true,
  })
);
app.post('/api/fees/payments/razorpay/webhook', express.raw({ type: 'application/json' }), verifyEnrollmentRazorpayWebhook);
app.use(express.json({ limit: '10mb' }));
const uploadsRoot = path.resolve(__dirname, '../uploads');
app.use('/uploads/cms', express.static(path.join(uploadsRoot, 'cms')));
app.get('/uploads/profile-photos/*', authenticate, async (req, res, next) => {
  try {
    const relativeKey = String(req.params[0] || '');
    if (!/^\d{4}-\d{2}\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/i.test(relativeKey)) {
      return res.status(404).end();
    }

    const profilePhotoUrl = `/uploads/profile-photos/${relativeKey}`;
    const user = await User.findById(req.user.id).select('profilePhotoUrl').lean();
    if (!user || user.profilePhotoUrl !== profilePhotoUrl) {
      return res.status(404).end();
    }

    const photoPath = path.resolve(uploadsRoot, 'profile-photos', relativeKey);
    const photoRoot = path.resolve(uploadsRoot, 'profile-photos') + path.sep;
    if (!photoPath.startsWith(photoRoot)) return res.status(404).end();

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(photoPath);
  } catch (err) {
    return next(err);
  }
});
app.get('/uploads/*', async (req, res, next) => {
  try {
    const relKey = String(req.params[0] || '').replace(/^\/+/, '');
    if (!relKey || relKey.includes('..')) {
      return res.status(404).end();
    }
    const asset = await MediaAsset.findOne({ storageKey: relKey, isDeleted: false })
      .select('+fileData mimeType')
      .lean();
    if (!asset?.fileData) {
      return res.status(404).end();
    }
    const buf = Buffer.isBuffer(asset.fileData) ? asset.fileData : asset.fileData.buffer;
    res.setHeader('Content-Type', asset.mimeType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.send(buf);
  } catch (err) {
    return next(err);
  }
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/otr', otrRoutes);
app.use('/api/fees', feeRoutes);
app.use('/api', lmsRoutes);
app.use('/api/support-tickets', supportRoutes);
app.use('/api/public/assessments', publicAssessmentRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/courses', courseRoutes);
app.use('/api/registrations', registrationRoutes);
app.use('/api/batches', batchRoutes);
app.use('/api/admin/career-applications', careerApplicationRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/trainer', trainerRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/assessments', assessmentRoutes);
app.use('/api/certificates', certificateRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/cms', cmsRoutes);
app.use('/api/inquiries', inquiryRoutes);

// Health Check API
app.get('/api/health', async (req, res) => {
  const start = Date.now();
  try {
    const conn = await connectDB();
    const latency = Date.now() - start;
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      service: 'BLA Backend API',
      database: {
        status: 'connected',
        name: conn.name || 'bla_db',
        latencyMs: latency,
      },
      registeredModelsCount: Object.keys(models).length,
    });
  } catch (error) {
    res.status(500).json({
      status: 'unhealthy',
      error: 'Database connection unavailable',
    });
  }
});

// Root ping
app.get('/', (req, res) => {
  res.json({
    message: 'Barrownz Learning Academy (BLA) Central API Engine is running.',
    status: 'online',
    version: '1.0.0'
  });
});

// 404 handler for unmatched API routes
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'API endpoint not found',
  });
});

// Centralized error handler (including CORS rejections)
app.use((err, req, res, next) => {
  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    success: false,
    message: err.message || 'Internal Server Error',
  });
});

connectDB().then(() => {
  console.log('✅ Connected to MongoDB: bla_db');
  app.listen(PORT, () => {
    console.log(`🚀 BLA Backend Server running on http://localhost:${PORT}`);
  });
}).catch(err => {
  console.error('❌ Failed to connect to MongoDB:', err);
});
