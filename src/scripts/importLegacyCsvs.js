import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { fileURLToPath } from 'url';
import { LegacyRecord } from '../models/LegacyRecord.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const OLD_DB_DIR = path.resolve(__dirname, '../../../OLD_DB_BLA');
const REDACT_KEYS = new Set(['password', 's_password', 'Password', 'otp']);

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

async function main() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGO_URI not found in backend/.env');
  await mongoose.connect(uri);
  console.log('Connected to MongoDB');

  const files = fs.readdirSync(OLD_DB_DIR).filter((f) => f.toLowerCase().endsWith('.csv')).sort();
  let totalInserted = 0;

  for (const file of files) {
    const fullPath = path.join(OLD_DB_DIR, file);
    const raw = fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '');
    if (!raw.trim()) continue;
    const rows = parseCsv(raw);
    if (rows.length < 2) continue;

    const headers = rows[0].map((h) => String(h || '').trim());
    const sourceTable = file.replace(/^BarrownzLearning_/, '').replace(/\.csv$/i, '');
    const ops = [];

    for (let i = 1; i < rows.length; i++) {
      const cells = rows[i];
      if (cells.length === 1 && cells[0] === '') continue;
      const payload = {};
      const searchParts = [];
      headers.forEach((h, idx) => {
        if (!h) return;
        const val = REDACT_KEYS.has(h) ? '[REDACTED]' : (cells[idx] ?? '');
        payload[h] = val;
        if (!REDACT_KEYS.has(h) && val) searchParts.push(String(val));
      });
      ops.push({
        updateOne: {
          filter: { sourceFile: file, rowNumber: i },
          update: {
            $setOnInsert: {
              sourceFile: file,
              sourceTable,
              rowNumber: i,
              rawPayload: payload,
              searchText: searchParts.join(' ').slice(0, 1000),
            },
          },
          upsert: true,
        },
      });
    }

    if (ops.length > 0) {
      await LegacyRecord.bulkWrite(ops, { ordered: false });
      totalInserted += ops.length;
      console.log(`Processed ${file}: ${ops.length} rows`);
    }
  }

  console.log(`Done! Total rows processed: ${totalInserted}`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
