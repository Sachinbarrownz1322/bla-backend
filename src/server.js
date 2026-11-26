import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import connectDB from './config/db.js';
import models from './models/index.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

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
        name: conn.connection?.name || 'bla_db',
        latencyMs: latency,
      },
      registeredModelsCount: Object.keys(models).length,
    });
  } catch (error) {
    res.status(500).json({
      status: 'unhealthy',
      error: error.message,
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

connectDB().then(() => {
  console.log('✅ Connected to MongoDB: bla_db');
  app.listen(PORT, () => {
    console.log(`🚀 BLA Backend Server running on http://localhost:${PORT}`);
  });
}).catch(err => {
  console.error('❌ Failed to connect to MongoDB:', err);
});
