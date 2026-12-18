import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import User from '../src/models/User.js';
import Role from '../src/models/Role.js';
import Course from '../src/models/Course.js';
import Batch from '../src/models/Batch.js';
import OTRProfile from '../src/models/OTRProfile.js';
import StudentDocument from '../src/models/StudentDocument.js';
import { Webinar } from '../src/models/Webinar.js';

import adminRoutes from '../src/routes/adminRoutes.js';
import publicRoutes from '../src/routes/publicRoutes.js';
import courseRoutes from '../src/routes/courseRoutes.js';
import trainerRoutes from '../src/routes/trainerRoutes.js';
import batchRoutes from '../src/routes/batchRoutes.js';

const TEST_MONGO_URI = `mongodb://127.0.0.1:27017/bla_phase2_security_courseupdate_${process.pid}?replicaSet=rs0`;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'admin_qa_test_jwt_secret_12345';

let server;
let baseUrl;
let adminUser;
let trainerA;
let trainerB;
let hrUser;
let studentUser;
let adminToken;
let trainerAToken;
let trainerBToken;
let hrToken;
let studentToken;

function signToken(user, roleName) {
  return jwt.sign(
    { userId: user._id.toString(), id: user._id.toString(), roleName, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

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

  const passwordHash = await bcrypt.hash('TestPass@123', 10);
  const adminRole = await Role.create({ name: 'ADMIN', displayName: 'Administrator', description: 'Admin' });
  const trainerRole = await Role.create({ name: 'TRAINER', displayName: 'Trainer', description: 'Trainer' });
  const studentRole = await Role.create({ name: 'STUDENT', displayName: 'Student', description: 'Student' });
  const hrRole = await Role.create({ name: 'HR', displayName: 'HR', description: 'HR' });

  adminUser = await User.create({
    name: 'QA Admin',
    email: 'qa.admin@test.local',
    phone: '9000000001',
    passwordHash,
    role: adminRole._id,
    isActive: true,
  });
  trainerA = await User.create({
    name: 'QA Trainer A',
    email: 'qa.trainer.a@test.local',
    phone: '9000000002',
    passwordHash,
    role: trainerRole._id,
    isActive: true,
  });
  trainerB = await User.create({
    name: 'QA Trainer B',
    email: 'qa.trainer.b@test.local',
    phone: '9000000003',
    passwordHash,
    role: trainerRole._id,
    isActive: true,
  });
  studentUser = await User.create({
    name: 'QA Student',
    email: 'qa.student@test.local',
    phone: '9000000004',
    passwordHash,
    role: studentRole._id,
    isActive: true,
  });
  hrUser = await User.create({
    name: 'QA HR', email: 'qa.hr@test.local', phone: '9000000005',
    passwordHash, role: hrRole._id, isActive: true,
  });

  adminToken = signToken(adminUser, 'ADMIN');
  trainerAToken = signToken(trainerA, 'TRAINER');
  trainerBToken = signToken(trainerB, 'TRAINER');
  studentToken = signToken(studentUser, 'STUDENT');
  hrToken = signToken(hrUser, 'HR');

  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRoutes);
  app.use('/api/public', publicRoutes);
  app.use('/api/courses', courseRoutes);
  app.use('/api/trainer', trainerRoutes);
  app.use('/api/batches', batchRoutes);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('Webinar Integration: Admin CRUD, persistence, validation, RBAC, and public field filtering', async () => {
  // 1. Unauthenticated request rejected
  const unauth = await api('/api/admin/webinars', {
    method: 'POST',
    body: { title: 'Unauth Webinar', date: '2026-12-25', startTime: '10:00' },
  });
  assert.equal(unauth.status, 401);

  // 2. Unauthorized role (TRAINER / STUDENT) rejected
  const trainerCreate = await api('/api/admin/webinars', {
    method: 'POST',
    token: trainerAToken,
    body: { title: 'Trainer Webinar', date: '2026-12-25', startTime: '10:00' },
  });
  assert.equal(trainerCreate.status, 403);

  const studentCreate = await api('/api/admin/webinars', {
    method: 'POST',
    token: studentToken,
    body: { title: 'Student Webinar', date: '2026-12-25', startTime: '10:00' },
  });
  assert.equal(studentCreate.status, 403);

  // 3. Invalid webinar data rejected
  const invalidRes = await api('/api/admin/webinars', {
    method: 'POST',
    token: adminToken,
    body: { title: '', startTime: '10:00' },
  });
  assert.equal(invalidRes.status, 400);

  // 4. Admin creates a webinar
  const createRes = await api('/api/admin/webinars', {
    method: 'POST',
    token: adminToken,
    body: {
      title: 'Cloud Architecture Masterclass',
      description: 'Deep dive into scalable systems',
      date: '2026-12-28',
      startTime: '14:00',
      endTime: '15:30',
      registrationUrl: 'https://example.com/register',
      status: 'upcoming',
    },
  });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.json.success, true);
  const createdWebinar = createRes.json.webinar || createRes.json.data;
  const webinarId = createdWebinar._id;
  assert.ok(webinarId);

  // 5. Persisted in MongoDB and retrievable via Admin GET
  const listRes = await api('/api/admin/webinars', { token: adminToken });
  assert.equal(listRes.status, 200);
  const adminList = listRes.json.webinars || listRes.json.data;
  assert.ok(adminList.some((w) => w._id === webinarId && w.title === 'Cloud Architecture Masterclass'));

  // 6. Admin updates webinar & values persist
  const updateRes = await api(`/api/admin/webinars/${webinarId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { title: 'Cloud Architecture Masterclass v2', status: 'completed' },
  });
  assert.equal(updateRes.status, 200);
  const updatedWebinar = updateRes.json.webinar || updateRes.json.data;
  assert.equal(updatedWebinar.title, 'Cloud Architecture Masterclass v2');
  assert.equal(updatedWebinar.status, 'completed');

  const dbDoc = await Webinar.findById(webinarId).lean();
  assert.equal(dbDoc.title, 'Cloud Architecture Masterclass v2');

  // 7. Public endpoint returns only intended public fields
  const pubRes = await api('/api/public/webinars');
  assert.equal(pubRes.status, 200);
  const pubList = pubRes.json.webinars || pubRes.json.data;
  const pubItem = pubList.find((w) => w._id === webinarId);
  assert.ok(pubItem);
  assert.equal(pubItem.createdBy, undefined, 'Public API must not expose createdBy');
  assert.equal(pubItem.__v, undefined, 'Public API must not expose __v');

  // 8. Unauthorized role cannot update or delete
  const trainerPatch = await api(`/api/admin/webinars/${webinarId}`, {
    method: 'PATCH',
    token: trainerAToken,
    body: { title: 'Hacked' },
  });
  assert.equal(trainerPatch.status, 403);

  const trainerDel = await api(`/api/admin/webinars/${webinarId}`, {
    method: 'DELETE',
    token: trainerAToken,
  });
  assert.equal(trainerDel.status, 403);

  // 9. Admin deletes webinar
  const delRes = await api(`/api/admin/webinars/${webinarId}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(delRes.status, 200);
  const deletedDoc = await Webinar.findById(webinarId);
  assert.equal(deletedDoc, null);
});

test('Course Update Integration: Admin update, invalid ID, Trainer ownership, and protected fields', async () => {
  const course = await Course.create({
    title: 'Full Stack QA',
    code: 'QA-101',
    slug: 'full-stack-qa',
    category: 'Web Development',
    durationWeeks: 12,
    durationWeeks: 12,
    durationDays: 84,
    fee: { amount: 15000, currency: 'INR' },
    discountPercent: 0,
    createdBy: trainerA._id,
    isActive: true,
  });

  // 1. Admin updates allowed fields & persists
  const adminUpd = await api(`/api/courses/${course._id}`, {
    method: 'PATCH',
    token: adminToken,
    body: {
      durationWeeks: 16,
      fee: { amount: 18000, currency: 'INR' },
      fee: { amount: 18000, currency: 'INR' },
      _id: new mongoose.Types.ObjectId().toString(),
      createdBy: trainerB._id.toString(),
    },
  });
  assert.equal(adminUpd.status, 200);
  const updatedCourse = adminUpd.json.course || adminUpd.json.data;
  assert.equal(updatedCourse.durationWeeks, 16);
  assert.equal(updatedCourse.fee.amount, 18000);
  assert.equal(updatedCourse.fee.amount, 18000);
  assert.equal(updatedCourse._id, course._id.toString(), '_id must not be modified');
  assert.equal(updatedCourse.createdBy.toString(), trainerA._id.toString(), 'createdBy must not be modified');
  const adminPersisted = await Course.findById(course._id).lean();
  assert.equal(adminPersisted.durationWeeks, 16, 'valid update must persist after reload');
  assert.equal(adminPersisted.approvalStatus, 'APPROVED', 'course approval must remain unchanged');

  const invalidValue = await api(`/api/courses/${course._id}`, {
    method: 'PATCH', token: adminToken, body: { durationWeeks: -5 },
  });
  assert.equal(invalidValue.status, 400);
  assert.equal((await Course.findById(course._id).lean()).durationWeeks, 16, 'invalid update must not persist');
  const invalidTitle = await api(`/api/courses/${course._id}`, {
    method: 'PATCH', token: adminToken, body: { title: 'x' },
  });
  assert.equal(invalidTitle.status, 400);

  // 2. Invalid course ID
  const badId = await api('/api/courses/invalid-id-123', {
    method: 'PATCH',
    token: adminToken,
    body: { duration: '10 Weeks' },
  });
  assert.equal(badId.status, 400);
  const missing = await api(`/api/courses/${new mongoose.Types.ObjectId()}`, {
    method: 'PATCH', token: adminToken, body: { title: 'Missing course update' },
  });
  assert.equal(missing.status, 404);

  // 3. Unauthorized role (STUDENT) rejected
  const studentUpd = await api(`/api/courses/${course._id}`, {
    method: 'PATCH',
    token: studentToken,
    body: { durationDays: 1 },
  });
  assert.equal(studentUpd.status, 403);

  // 4. Trainer B cannot update Trainer A's course
  const otherTrainerUpd = await api(`/api/courses/${course._id}`, {
    method: 'PATCH',
    token: trainerBToken,
    body: { durationDays: 56 },
  });
  assert.equal(otherTrainerUpd.status, 403);

  // 5. Trainer A can update their own course
  const ownerUpd = await api(`/api/courses/${course._id}`, {
    method: 'PATCH',
    token: trainerAToken,
    body: { durationWeeks: 20 },
  });
  assert.equal(ownerUpd.status, 200);
  const persisted = await Course.findById(course._id).lean();
  assert.equal(persisted.durationWeeks, 20);
  assert.equal(persisted.approvalStatus, 'APPROVED');
});

test('Student Documents Integration: Admin access, Trainer batch-scoping, status persistence, and RBAC', async () => {
  const course = await Course.create({
    title: 'Doc Test Course',
    code: 'DOC-101',
    slug: 'doc-test-course',
    category: 'Web Development',
    durationWeeks: 8,
    fee: { amount: 5000, currency: 'INR' },
    createdBy: adminUser._id,
  });
  const batchA = await Batch.create({
    name: 'Batch A',
    code: 'BA-1',
    course: course._id,
    trainer: trainerA._id,
    students: [{ student: studentUser._id }],
    startDate: new Date(),
  });

  const otr = await OTRProfile.create({
    user: studentUser._id,
    otrNumber: 'BLA2026999001',
    fullName: studentUser.name,
    fatherName: 'QA Father',
    dob: new Date('2000-01-01'),
    gender: 'Male',
    email: studentUser.email,
    phone: studentUser.phone,
    address: { city: 'Lucknow', district: 'Lucknow', state: 'UP', pincode: '226001' },
    education: { highestQualification: 'B.Tech', collegeUniversity: 'AKTU', passingYear: 2024 },
    trainingTrack: 'SUMMER',
  });

  const doc = await StudentDocument.create({
    otrProfile: otr._id,
    user: studentUser._id,
    docType: 'OTHER',
    fileName: 'aadhaar-qa.pdf',
    fileUrl: '/uploads/private/aadhaar-qa.pdf',
    status: 'PENDING',
  });

  // 1. Unauthenticated & STUDENT rejected
  const unauth = await api('/api/admin/documents');
  assert.equal(unauth.status, 401);

  const studentRes = await api('/api/admin/documents', { token: studentToken });
  assert.equal(studentRes.status, 403);

  // 2. Admin can list documents
  const adminList = await api('/api/admin/documents', { token: adminToken });
  assert.equal(adminList.status, 200);
  assert.ok((adminList.json.documents || adminList.json.data).some((d) => d._id === doc._id.toString()));

  // 3. Trainer A (assigned to Batch A) can see student's document; Trainer B cannot
  const trainerAList = await api('/api/trainer/documents', { token: trainerAToken });
  assert.equal(trainerAList.status, 200);
  assert.ok((trainerAList.json.documents || trainerAList.json.data).some((d) => d._id === doc._id.toString()));

  const trainerBList = await api('/api/trainer/documents', { token: trainerBToken });
  assert.equal(trainerBList.status, 200);
  assert.equal((trainerBList.json.documents || trainerBList.json.data).some((d) => d._id === doc._id.toString()), false);

  // 4. Invalid status rejected
  const badStatus = await api(`/api/admin/documents/${doc._id}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'INVALID_STATUS' },
  });
  assert.equal(badStatus.status, 400);

  // 5. Status update persists
  const approveRes = await api(`/api/admin/documents/${doc._id}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'APPROVED', remarks: 'Verified in QA' },
  });
  assert.equal(approveRes.status, 200);
  const updatedDoc = await StudentDocument.findById(doc._id).lean();
  assert.equal(updatedDoc.status, 'APPROVED');
  assert.ok(batchA._id);
});

test('HR and Trainer document access is batch-scoped; Admin access and review persistence', async () => {
  await Promise.all([
    StudentDocument.deleteMany({}), Batch.deleteMany({}), OTRProfile.deleteMany({}),
  ]);
  const course = await Course.create({
    title: 'Document Scope Course', code: 'SCOPE-1', slug: 'document-scope-course',
    category: 'Web Development', durationWeeks: 8, fee: { amount: 5000, currency: 'INR' },
    createdBy: adminUser._id,
  });
  const studentB = await User.create({
    name: 'QA Student B', email: 'qa.student.b@test.local', phone: '9000000006',
    passwordHash: await bcrypt.hash('TestPass@123', 10), role: (await Role.findOne({ name: 'STUDENT' }))._id, isActive: true,
  });
  const authorizedBatch = await Batch.create({
    name: 'HR owned batch', code: 'SCOPE-HR', course: course._id, trainer: trainerA._id,
    createdBy: hrUser._id, students: [{ student: studentUser._id }], startDate: new Date(),
  });
  await Batch.create({
    name: 'Other HR batch', code: 'SCOPE-OTHER', course: course._id, trainer: trainerB._id,
    createdBy: adminUser._id, students: [{ student: studentB._id }], startDate: new Date(),
  });
  const otrA = await OTRProfile.create({
    user: studentUser._id, otrNumber: 'BLA2026999101', fullName: studentUser.name, fatherName: 'QA',
    dob: new Date('2000-01-01'), gender: 'Male', email: studentUser.email, phone: studentUser.phone,
    address: { city: 'Lucknow', district: 'Lucknow', state: 'UP', pincode: '226001' },
    education: { highestQualification: 'B.Tech', collegeUniversity: 'AKTU', passingYear: 2024 }, trainingTrack: 'SUMMER',
  });
  const otrB = await OTRProfile.create({
    user: studentB._id, otrNumber: 'BLA2026999102', fullName: studentB.name, fatherName: 'QA',
    dob: new Date('2000-01-01'), gender: 'Male', email: studentB.email, phone: studentB.phone,
    address: { city: 'Lucknow', district: 'Lucknow', state: 'UP', pincode: '226001' },
    education: { highestQualification: 'B.Tech', collegeUniversity: 'AKTU', passingYear: 2024 }, trainingTrack: 'SUMMER',
  });
  const [docA, docB] = await StudentDocument.create([
    { otrProfile: otrA._id, user: studentUser._id, docType: 'OTHER', fileName: 'a.pdf', fileUrl: '/private/a', status: 'PENDING' },
    { otrProfile: otrB._id, user: studentB._id, docType: 'OTHER', fileName: 'b.pdf', fileUrl: '/private/b', status: 'PENDING' },
  ]);

  const hrList = await api('/api/admin/documents', { token: hrToken });
  assert.equal(hrList.status, 200);
  assert.deepEqual(hrList.json.documents.map((d) => d._id), [docA._id.toString()]);
  const hrDenied = await api(`/api/admin/documents/${docB._id}/download`, { token: hrToken });
  assert.equal(hrDenied.status, 403);
  const hrReviewDenied = await api(`/api/admin/documents/${docB._id}/status`, {
    method: 'PATCH', token: hrToken, body: { status: 'APPROVED' },
  });
  assert.equal(hrReviewDenied.status, 403);

  const trainerList = await api('/api/trainer/documents', { token: trainerAToken });
  assert.equal(trainerList.status, 200);
  assert.ok(trainerList.json.documents.some((d) => d._id === docA._id.toString()));
  assert.equal(trainerList.json.documents.some((d) => d._id === docB._id.toString()), false);
  const trainerDenied = await api(`/api/trainer/documents/${docB._id}/download`, { token: trainerAToken });
  assert.equal(trainerDenied.status, 403);

  const adminList = await api('/api/admin/documents', { token: adminToken });
  assert.equal(adminList.status, 200);
  assert.equal(adminList.json.documents.length, 2);
  const approve = await api(`/api/admin/documents/${docA._id}/status`, {
    method: 'PATCH', token: adminToken, body: { status: 'APPROVED' },
  });
  assert.equal(approve.status, 200);
  const persisted = await StudentDocument.findById(docA._id).lean();
  assert.equal(persisted.status, 'APPROVED');
  assert.equal(persisted.isVerified, true);
  assert.equal(String(persisted.verifiedBy), String(adminUser._id));
  assert.ok(authorizedBatch._id);
});
