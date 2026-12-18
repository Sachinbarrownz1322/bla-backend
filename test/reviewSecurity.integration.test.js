import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { User } from '../src/models/User.js';
import Role from '../src/models/Role.js';
import { CmsTestimonial } from '../src/models/CmsModels.js';
import publicRoutes from '../src/routes/publicRoutes.js';
import cmsRoutes from '../src/routes/cmsRoutes.js';

const uri = `mongodb://127.0.0.1:27017/bla_review_security_${process.pid}?replicaSet=rs0`;
const secret = 'review_security_test_secret_123456';
let server;
let baseUrl;
let admin;
let adminToken;
let studentToken;

async function request(path, { method = 'GET', token, body, ip = '198.51.100.10' } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}

test.before(async () => {
  process.env.JWT_SECRET = secret;
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const [role, studentRole] = await Promise.all([
    Role.create({ name: 'ADMIN', displayName: 'Admin', description: 'test' }),
    Role.create({ name: 'STUDENT', displayName: 'Student', description: 'test' }),
  ]);
  const passwordHash = await bcrypt.hash('TestPass@123', 10);
  admin = await User.create({
    name: 'QA Admin', email: 'review-admin@test.local', phone: '9000000011',
    passwordHash, role: role._id, roleName: 'ADMIN', isActive: true,
  });
  const student = await User.create({ name: 'QA Student', email: 'review-student@test.local', phone: '9000000012', passwordHash, role: studentRole._id, roleName: 'STUDENT', isActive: true });
  adminToken = jwt.sign({ userId: admin._id.toString(), id: admin._id.toString(), roleName: 'ADMIN' }, secret, { expiresIn: '1h' });
  studentToken = jwt.sign({ userId: student._id.toString(), id: student._id.toString(), roleName: 'STUDENT' }, secret, { expiresIn: '1h' });
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/public', publicRoutes);
  app.use('/api/cms', cmsRoutes);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ success: false, message: err.message }));
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const valid = (overrides = {}) => ({
  studentName: 'QA Review Student', email: 'student@test.local', courseName: 'MERN',
  companyOrCollege: 'QA College', rating: 5,
  review: 'The practical training and mentor support were excellent.', ...overrides,
});

test('Public review validation, sanitization, duplicate protection, and immediate public publishing', async () => {
  const ip = '198.51.100.11';
  assert.equal((await request('/api/public/reviews', { method: 'POST', body: valid({ review: '   ' }), ip: '198.51.100.13' })).status, 400);
  assert.equal((await request('/api/public/reviews', { method: 'POST', body: valid({ rating: 6 }), ip: '198.51.100.14' })).status, 400);
  assert.equal((await request('/api/public/reviews', { method: 'POST', body: valid({ email: 'not-an-email' }), ip: '198.51.100.15' })).status, 400);
  assert.equal((await request('/api/public/reviews', { method: 'POST', body: valid({ website: 'filled honeypot' }), ip: '198.51.100.16' })).status, 400);
  assert.equal((await request('/api/public/reviews', { method: 'POST', body: valid({ review: 'Visit https://spam.example for details and follow up.' }), ip: '198.51.100.17' })).status, 400);
  assert.equal((await request('/api/public/reviews', { method: 'POST', body: valid({ studentName: '<script>alert(1)</script>' }), ip })).status, 400);
  const clean = valid({ studentName: '<b>QA Review Student</b>', review: '<script>alert(1)</script><p>The practical training and mentor support were excellent.</p>' });
  const created = await request('/api/public/reviews', { method: 'POST', body: clean, ip });
  assert.equal(created.status, 201);
  const stored = await CmsTestimonial.findById(created.body.reviewId).lean();
  assert.equal(stored.studentName, 'QA Review Student');
  assert.equal(stored.review, 'The practical training and mentor support were excellent.');
  assert.equal(stored.status, 'PUBLISHED');
  assert.equal(stored.moderationStatus, 'APPROVED');
  const duplicate = await request('/api/public/reviews', { method: 'POST', body: clean, ip });
  assert.equal(duplicate.status, 409);
  const publicList = await request('/api/public/reviews');
  assert.ok(publicList.body.reviews.some((review) => review._id === created.body.reviewId));
});

test('Public review route rate limits repeated IP submissions', async () => {
  for (let i = 0; i < 5; i++) {
    const response = await request('/api/public/reviews', { method: 'POST', ip: '198.51.100.12', body: valid({
      email: '', studentName: `Rate User ${i}`, review: `Rate test review content number ${i} is sufficiently long.`,
    }) });
    assert.equal(response.status, 201);
  }
  const limited = await request('/api/public/reviews', { method: 'POST', ip: '198.51.100.12', body: valid({ email: '', studentName: 'Rate User 6' }) });
  assert.equal(limited.status, 429);
});

test('Existing approved reviews remain public and admin moderation still approves and rejects', async () => {
  const approved = await CmsTestimonial.create({ studentName: 'Existing CMS', review: 'Existing approved review remains visible.', rating: 4, status: 'PUBLISHED', moderationStatus: 'APPROVED', isActive: true, isDeleted: false });
  const pending = await CmsTestimonial.create({ studentName: 'Pending CMS', review: 'Review awaiting moderation by administrator.', rating: 5, status: 'DRAFT', moderationStatus: 'PENDING', isActive: true, isDeleted: false });
  let publicList = await request('/api/public/reviews');
  assert.ok(publicList.body.reviews.some((review) => review._id === approved._id.toString()));
  assert.equal(publicList.body.reviews.some((review) => review._id === pending._id.toString()), false);
  assert.equal((await request(`/api/cms/reviews/${pending._id}/moderate`, { method: 'PATCH', body: { action: 'APPROVE' } })).status, 401, 'Admin moderation endpoint requires authentication');
  assert.equal((await request(`/api/cms/reviews/${pending._id}/moderate`, { method: 'PATCH', token: studentToken, body: { action: 'APPROVE' } })).status, 403, 'Student role cannot moderate reviews');
  const approve = await request(`/api/cms/reviews/${pending._id}/moderate`, { method: 'PATCH', token: adminToken, body: { action: 'APPROVE' } });
  assert.equal(approve.status, 200);
  assert.equal((await CmsTestimonial.findById(pending._id).lean()).status, 'PUBLISHED');
  const reject = await request(`/api/cms/reviews/${pending._id}/moderate`, { method: 'PATCH', token: adminToken, body: { action: 'REJECT' } });
  assert.equal(reject.status, 200);
  assert.equal((await CmsTestimonial.findById(pending._id).lean()).moderationStatus, 'REJECTED');
  publicList = await request('/api/public/reviews');
  assert.equal(publicList.body.reviews.some((review) => review._id === pending._id.toString()), false);
});
