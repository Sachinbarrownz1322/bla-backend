import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import User from '../src/models/User.js';
import Role from '../src/models/Role.js';
import CmsJob from '../src/models/CmsJob.js';
import cmsRoutes from '../src/routes/cmsRoutes.js';
import publicRoutes from '../src/routes/publicRoutes.js';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/bla_test_careers?replicaSet=rs0';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase1_test_jwt_secret_key_12345';

let server;
let baseUrl;
let adminToken;
let studentToken;

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

test.before(async () => {
  await mongoose.connect(TEST_MONGO_URI);
  await mongoose.connection.dropDatabase();

  const app = express();
  app.use(express.json());
  app.use('/api/cms', cmsRoutes);
  app.use('/api/public', publicRoutes);
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ message: err.message || 'Internal Server Error' });
  });

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [adminRole, studentRole] = await Promise.all([
    Role.create({ name: 'ADMIN', displayName: 'Admin', permissions: [] }),
    Role.create({ name: 'STUDENT', displayName: 'Student', permissions: [] }),
  ]);

  const passwordHash = await bcrypt.hash('Password@123', 10);
  const [adminUser, studentUser] = await Promise.all([
    User.create({
      name: 'Careers Admin',
      email: 'admin.careers@test.local',
      phone: '9200000001',
      passwordHash,
      role: adminRole._id,
      roleName: 'ADMIN',
      isActive: true,
      isEmailVerified: true,
    }),
    User.create({
      name: 'Careers Student',
      email: 'student.careers@test.local',
      phone: '9200000002',
      passwordHash,
      role: studentRole._id,
      roleName: 'STUDENT',
      isActive: true,
      isEmailVerified: true,
    }),
  ]);

  adminToken = jwt.sign({ userId: String(adminUser._id), roleName: 'ADMIN', sessionVersion: 0 }, process.env.JWT_SECRET);
  studentToken = jwt.sign({ userId: String(studentUser._id), roleName: 'STUDENT', sessionVersion: 0 }, process.env.JWT_SECRET);
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('Careers CMS: Draft -> Publish -> Edit -> Public API -> Archive -> RBAC', async () => {
  // 1. Unauthorized access blocked
  const unauth = await api('/api/cms/jobs', { method: 'POST', body: { title: 'Test', slug: 'test' } });
  assert.equal(unauth.status, 401);
  const forbidden = await api('/api/cms/jobs', { method: 'POST', token: studentToken, body: { title: 'Test', slug: 'test' } });
  assert.equal(forbidden.status, 403);

  // 2. Create Draft job
  const createRes = await api('/api/cms/jobs', {
    method: 'POST',
    token: adminToken,
    body: {
      title: 'Senior React Mentor',
      slug: 'senior-react-mentor',
      department: 'Technical Faculty',
      location: 'Lucknow',
      status: 'DRAFT',
    },
  });
  assert.equal(createRes.status, 201);
  const jobId = createRes.json?.item?._id;
  assert.ok(jobId);

  // 3. Draft not exposed publicly
  const pubDraft = await api('/api/public/careers/jobs');
  assert.equal(pubDraft.status, 200);
  assert.equal((pubDraft.json?.jobs || []).length, 0);
  const pubDraftSlug = await api('/api/public/careers/jobs/senior-react-mentor');
  assert.equal(pubDraftSlug.status, 404);

  // 4. Publish job
  const pubRes = await api(`/api/cms/jobs/${jobId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'PUBLISHED', shortDescription: 'Mentor students in React & Next.js' },
  });
  assert.equal(pubRes.status, 200);

  // 5. Public API returns published job
  const pubList = await api('/api/public/careers/jobs');
  assert.equal(pubList.status, 200);
  assert.equal((pubList.json?.jobs || []).length, 1);
  assert.equal(pubList.json.jobs[0].title, 'Senior React Mentor');
  assert.equal(pubList.json.jobs[0].createdBy, undefined);

  const pubDetail = await api('/api/public/careers/jobs/senior-react-mentor');
  assert.equal(pubDetail.status, 200);
  assert.equal(pubDetail.json?.job?.shortDescription, 'Mentor students in React & Next.js');

  // 6. Archive job -> disappears from public API & detail returns 404
  const archRes = await api(`/api/cms/jobs/${jobId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'ARCHIVED' },
  });
  assert.equal(archRes.status, 200);

  const pubAfterArchive = await api('/api/public/careers/jobs');
  assert.equal((pubAfterArchive.json?.jobs || []).length, 0);
  const pubDetailArchived = await api('/api/public/careers/jobs/senior-react-mentor');
  assert.equal(pubDetailArchived.status, 404);

  // 7. Verify MongoDB persistence
  const dbDoc = await CmsJob.findById(jobId).lean();
  assert.equal(dbDoc.status, 'ARCHIVED');
});
