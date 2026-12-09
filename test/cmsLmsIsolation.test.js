import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

import User from '../src/models/User.js';
import Role from '../src/models/Role.js';
import Course from '../src/models/Course.js';
import CmsCourse from '../src/models/CmsCourse.js';
import authRoutes from '../src/routes/authRoutes.js';
import cmsRoutes from '../src/routes/cmsRoutes.js';
import courseRoutes from '../src/routes/courseRoutes.js';
import publicRoutes from '../src/routes/publicRoutes.js';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/bla_test_qg?replicaSet=rs0';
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
  app.use('/api/auth', authRoutes);
  app.use('/api/cms', cmsRoutes);
  app.use('/api/courses', courseRoutes);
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
  await Promise.all([
    User.create({
      name: 'CMS Admin',
      email: 'admin.iso@test.local',
      phone: '9100000001',
      passwordHash,
      role: adminRole._id,
      roleName: 'ADMIN',
      isActive: true,
      isEmailVerified: true,
    }),
    User.create({
      name: 'ISO Student',
      email: 'student.iso@test.local',
      phone: '9100000002',
      passwordHash,
      role: studentRole._id,
      roleName: 'STUDENT',
      isActive: true,
      isEmailVerified: true,
    }),
  ]);

  const [aLogin, sLogin] = await Promise.all([
    api('/api/auth/login', { method: 'POST', body: { email: 'admin.iso@test.local', password: 'Password@123', loginPortal: 'STAFF' } }),
    api('/api/auth/login', { method: 'POST', body: { email: 'student.iso@test.local', password: 'Password@123', loginPortal: 'STUDENT' } }),
  ]);

  const extractToken = (res) => {
    // Use jwt from login response or Set-Cookie
    return res.json?.token || null;
  };
  // Sign directly if cookie-only
  const jwt = await import('jsonwebtoken');
  const adminUser = await User.findOne({ email: 'admin.iso@test.local' }).lean();
  const studentUser = await User.findOne({ email: 'student.iso@test.local' }).lean();
  adminToken = extractToken(aLogin) || jwt.default.sign({ userId: String(adminUser._id), roleName: 'ADMIN', sessionVersion: 0 }, process.env.JWT_SECRET);
  studentToken = extractToken(sLogin) || jwt.default.sign({ userId: String(studentUser._id), roleName: 'STUDENT', sessionVersion: 0 }, process.env.JWT_SECRET);
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('CMS & LMS Course Data Isolation + Authorization', async () => {
  // 1. Create an LMS course
  const lmsRes = await api('/api/courses', {
    method: 'POST',
    token: adminToken,
    body: {
      code: 'LMS-ISO-101',
      title: 'Internal LMS Course',
      slug: 'internal-lms-course',
      category: 'Web Development',
      durationWeeks: 12,
      fee: { amount: 15000, currency: 'INR' },
    },
  });
  assert.equal(lmsRes.status, 201);
  const lmsCourseId = lmsRes.json?.course?._id;
  assert.ok(lmsCourseId);

  // 2. Verify LMS course does NOT appear in public CMS courses
  const pubBefore = await api('/api/public/cms/courses');
  assert.equal(pubBefore.status, 200);
  assert.equal((pubBefore.json?.courses || []).length, 0);

  // 3. Create a DRAFT CMS course -> should NOT appear publicly
  const draftCms = await api('/api/cms/courses', {
    method: 'POST',
    token: adminToken,
    body: {
      title: 'Public Full Stack Course',
      slug: 'public-full-stack-course',
      shortDescription: 'Draft description',
      status: 'DRAFT',
    },
  });
  assert.equal(draftCms.status, 201);
  const cmsId = draftCms.json?.item?._id;
  assert.ok(cmsId);

  const pubDraft = await api('/api/public/cms/courses');
  assert.equal((pubDraft.json?.courses || []).length, 0);

  // 4. Publish CMS course -> appears publicly, LMS course untouched
  const pubPatch = await api(`/api/cms/courses/${cmsId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'PUBLISHED', shortDescription: 'Published description' },
  });
  assert.equal(pubPatch.status, 200);

  const pubAfter = await api('/api/public/cms/courses');
  assert.equal((pubAfter.json?.courses || []).length, 1);
  assert.equal(pubAfter.json.courses[0].title, 'Public Full Stack Course');
  assert.equal(pubAfter.json.courses[0].createdBy, undefined);

  const pubSlug = await api('/api/public/cms/courses/public-full-stack-course');
  assert.equal(pubSlug.status, 200);
  assert.equal(pubSlug.json?.course?.shortDescription, 'Published description');

  // Verify LMS course is completely unchanged
  const lmsDoc = await Course.findById(lmsCourseId).lean();
  assert.equal(lmsDoc.title, 'Internal LMS Course');

  // 5. Archive CMS course -> disappears from public, LMS course still intact
  const archCms = await api(`/api/cms/courses/${cmsId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'ARCHIVED' },
  });
  assert.equal(archCms.status, 200);

  const pubAfterArchive = await api('/api/public/cms/courses');
  assert.equal((pubAfterArchive.json?.courses || []).length, 0);
  const pubSlugArchived = await api('/api/public/cms/courses/public-full-stack-course');
  assert.equal(pubSlugArchived.status, 404);

  const lmsDocAfter = await Course.findById(lmsCourseId).lean();
  assert.equal(lmsDocAfter.title, 'Internal LMS Course');

  // 6. Authorization: Student & Unauthenticated cannot modify CMS or LMS courses
  const stuCms = await api('/api/cms/courses', { method: 'POST', token: studentToken, body: { title: 'Hack', slug: 'hack' } });
  assert.equal(stuCms.status, 403);
  const stuLms = await api('/api/courses', { method: 'POST', token: studentToken, body: { title: 'Hack' } });
  assert.equal(stuLms.status, 403);
  const unauthCms = await api('/api/cms/courses', { method: 'POST', body: { title: 'Hack', slug: 'hack' } });
  assert.equal(unauthCms.status, 401);
});
