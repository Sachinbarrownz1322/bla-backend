import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import User from '../src/models/User.js';
import Role from '../src/models/Role.js';
import Course from '../src/models/Course.js';
import Batch from '../src/models/Batch.js';
import batchRoutes from '../src/routes/batchRoutes.js';
import courseRoutes from '../src/routes/courseRoutes.js';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/bla_test_approval_workflows?replicaSet=rs0';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'approval_workflow_test_secret';

let server;
let baseUrl;
let hrToken;
let adminToken;
let courseId;
let trainerId;

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => null);
  return { status: response.status, json };
}

test.before(async () => {
  await mongoose.connect(TEST_MONGO_URI);
  await mongoose.connection.dropDatabase();

  const app = express();
  app.use(express.json());
  app.use('/api/batches', batchRoutes);
  app.use('/api/courses', courseRoutes);
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || err.status || 500).json({ success: false, message: err.message });
  });

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [hrRole, adminRole, trainerRole] = await Promise.all([
    Role.create({ name: 'HR', displayName: 'HR', permissions: [] }),
    Role.create({ name: 'ADMIN', displayName: 'Admin', permissions: [] }),
    Role.create({ name: 'TRAINER', displayName: 'Trainer', permissions: [] }),
  ]);
  const passwordHash = await bcrypt.hash('Password@123', 10);
  const [hrUser, adminUser, trainerUser] = await Promise.all([
    User.create({ name: 'Approval HR', email: 'approval.hr@test.local', phone: '9400000001', passwordHash, role: hrRole._id, roleName: 'HR', isActive: true }),
    User.create({ name: 'Approval Admin', email: 'approval.admin@test.local', phone: '9400000002', passwordHash, role: adminRole._id, roleName: 'ADMIN', isActive: true }),
    User.create({ name: 'Approval Trainer', email: 'approval.trainer@test.local', phone: '9400000003', passwordHash, role: trainerRole._id, roleName: 'TRAINER', isActive: true }),
  ]);
  trainerId = trainerUser._id;
  hrToken = jwt.sign({ userId: String(hrUser._id), roleName: 'HR', sessionVersion: 0 }, process.env.JWT_SECRET);
  adminToken = jwt.sign({ userId: String(adminUser._id), roleName: 'ADMIN', sessionVersion: 0 }, process.env.JWT_SECRET);

  const course = await Course.create({
    code: 'APPROVAL-COURSE',
    title: 'Approval Course',
    slug: 'approval-course',
    category: 'Programming Languages',
    durationDays: 45,
    durationWeeks: 7,
    fee: { amount: 1000, currency: 'INR', feeType: 'ONE_TIME' },
    isActive: true,
    approvalStatus: 'APPROVED',
  });
  courseId = course._id;
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('HR creates pending batch/course; Admin approves; HR cannot self-approve', async () => {
  const courseCreate = await api('/api/courses', {
    method: 'POST',
    token: hrToken,
    body: {
      code: 'HR-NEW-COURSE',
      title: 'HR New Course',
      slug: 'hr-new-course',
      category: 'Programming Languages',
      durationDays: 45,
      durationWeeks: 7,
      fee: { amount: 5000, currency: 'INR', feeType: 'ONE_TIME' },
    },
  });
  assert.equal(courseCreate.status, 201);
  const pendingCourseId = courseCreate.json.course._id;
  const pendingCourseDb = await Course.findById(pendingCourseId).lean();
  assert.equal(pendingCourseDb.approvalStatus, 'PENDING');
  assert.equal(pendingCourseDb.isActive, false);

  const courseHrSelfApprove = await api(`/api/courses/${pendingCourseId}/approval`, {
    method: 'PATCH',
    token: hrToken,
    body: { decision: 'APPROVED' },
  });
  assert.equal(courseHrSelfApprove.status, 403);

  const courseApprove = await api(`/api/courses/${pendingCourseId}/approval`, {
    method: 'PATCH',
    token: adminToken,
    body: { decision: 'APPROVED' },
  });
  assert.equal(courseApprove.status, 200);
  const approvedCourseDb = await Course.findById(pendingCourseId).lean();
  assert.equal(approvedCourseDb.approvalStatus, 'APPROVED');
  assert.equal(approvedCourseDb.isActive, true);

  const batchCreate = await api('/api/batches', {
    method: 'POST',
    token: hrToken,
    body: {
      code: 'HR-PENDING-BATCH',
      name: 'HR Pending Batch',
      course: String(courseId),
      trainer: String(trainerId),
      startDate: '2026-12-20',
      maxCapacity: 30,
    },
  });
  assert.equal(batchCreate.status, 201);
  const pendingBatchId = batchCreate.json.batch._id;
  const pendingBatchDb = await Batch.findById(pendingBatchId).lean();
  assert.equal(pendingBatchDb.approvalStatus, 'PENDING');
  assert.equal(pendingBatchDb.status, 'PENDING_APPROVAL');

  const batchHrSelfApprove = await api(`/api/batches/${pendingBatchId}/approval`, {
    method: 'PATCH',
    token: hrToken,
    body: { decision: 'APPROVED' },
  });
  assert.equal(batchHrSelfApprove.status, 403);

  const batchApprove = await api(`/api/batches/${pendingBatchId}/approval`, {
    method: 'PATCH',
    token: adminToken,
    body: { decision: 'APPROVED' },
  });
  assert.equal(batchApprove.status, 200);
  const approvedBatchDb = await Batch.findById(pendingBatchId).lean();
  assert.equal(approvedBatchDb.approvalStatus, 'APPROVED');
  assert.equal(approvedBatchDb.status, 'UPCOMING');
});
