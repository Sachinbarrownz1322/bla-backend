import { Counter } from "../models/Counter.js";
import { OTRProfile } from "../models/OTRProfile.js";
import { connectDB } from "../config/db.js";

/**
 * Generates an atomic, concurrency-safe, sequential OTR Number
 * Format: BLAYYYYXXXXX (e.g. BLA202600001)
 *
 * Uses MongoDB findOneAndUpdate with $inc on the 'counters' collection
 * and verifies against existing OTRProfile records to prevent E11000 collisions.
 */
export async function generateOTRNumber(targetYear = new Date().getFullYear()) {
  await connectDB();

  const key = `otr_${targetYear}`;
  const prefix = `BLA${targetYear}`;

  let counter = await Counter.findOneAndUpdate(
    { key },
    { $inc: { seq: 1 } },
    {
      returnDocument: "after",
      upsert: true,
      setDefaultsOnInsert: true,
    }
  );

  let otrNumber = `${prefix}${String(counter.seq).padStart(5, "0")}`;

  // If counter was behind existing OTRProfile records, sync to max + 1
  if (await OTRProfile.exists({ otrNumber })) {
    const latest = await OTRProfile.findOne({ otrNumber: new RegExp(`^${prefix}\\d+$`) })
      .sort({ otrNumber: -1 })
      .select("otrNumber")
      .lean();
    const maxSeq = latest ? parseInt(latest.otrNumber.slice(prefix.length), 10) || 0 : counter.seq;
    counter = await Counter.findOneAndUpdate(
      { key },
      { $set: { seq: maxSeq + 1 } },
      { returnDocument: "after", upsert: true }
    );
    otrNumber = `${prefix}${String(counter.seq).padStart(5, "0")}`;
  }

  return otrNumber;
}

export default generateOTRNumber;
