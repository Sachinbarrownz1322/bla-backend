import { Counter } from '../models/Counter.js';
import { Certificate } from '../models/Certificate.js';
import { connectDB } from '../config/db.js';

/**
 * Generates an atomic, concurrency-safe sequential Certificate ID
 * Format: BLA-CERT-YYYY-XXXXX (e.g. BLA-CERT-2026-00001)
 */
export async function generateCertificateId(targetYear = new Date().getFullYear()) {
  await connectDB();

  const key = `cert_${targetYear}`;

  for (;;) {
    const counter = await Counter.findOneAndUpdate(
      { key },
      { $inc: { seq: 1 } },
      { returnDocument: 'after', upsert: true },
    );
    const certificateId = `BLA-CERT-${targetYear}-${String(counter.seq).padStart(5, '0')}`;
    // Older imports can contain IDs ahead of the counter.
    if (!(await Certificate.exists({ certificateId }))) return certificateId;
  }
}

export function certificateVerificationUrl(certificateId) {
  const origin = process.env.PUBLIC_WEBSITE_URL?.trim()
    || (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',')[0].trim();
  const url = new URL('/Home/VerifyCertificate', origin);
  url.searchParams.set('id', certificateId);
  return url.toString();
}

export default generateCertificateId;
