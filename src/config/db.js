import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envPath = path.resolve(__dirname, '../../.env');

dotenv.config({ path: envPath });

const MONGODB_URI =
  process.env.MONGODB_URI ||
  (process.env.NODE_ENV === 'production'
    ? null
    : 'mongodb://127.0.0.1:27017/bla_db');

if (!MONGODB_URI) {
  throw new Error('MONGODB_URI must be configured when NODE_ENV=production');
}

let connectionPromise = null;
let listenersAttached = false;

export async function connectDB() {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (!listenersAttached) {
    listenersAttached = true;
    mongoose.connection.on('error', (err) => {
      console.error('MongoDB connection error:', err.message);
    });
  }

  if (!connectionPromise) {
    connectionPromise = mongoose
      .connect(MONGODB_URI, {
        bufferCommands: false,
      })
      .then((m) => m.connection)
      .catch((err) => {
        connectionPromise = null;
        console.error('Failed to connect to MongoDB:', err.message);
        throw err;
      });
  }

  return await connectionPromise;
}

export default connectDB;
