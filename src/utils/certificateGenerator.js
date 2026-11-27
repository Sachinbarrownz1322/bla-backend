import { Counter } from '../models/Counter.js';
import { connectDB } from '../config/db.js';

/**
 * Generates an atomic, concurrency-safe sequential Certificate ID
 * Format: BLA-CERT-YYYY-XXXXX (e.g. BLA-CERT-2026-00001)
 */
export async function generateCertificateId(targetYear = new Date().getFullYear()) {
  await connectDB();

  const key = `cert_${targetYear}`;

  const counter = await Counter.findOneAndUpdate(
    { key },
    { $inc: { seq: 1 } },
    {
      returnDocument: 'after',
      upsert: true,
      setDefaultsOnInsert: true,
    }
  );

  const sequentialNumber = String(counter.seq).padStart(5, '0');
  return `BLA-CERT-${targetYear}-${sequentialNumber}`;
}

export default generateCertificateId;
