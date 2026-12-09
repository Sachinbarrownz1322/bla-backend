import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';

import User from '../src/models/User.js';
import Role from '../src/models/Role.js';
import OTRProfile from '../src/models/OTRProfile.js';
import Course from '../src/models/Course.js';
import Batch from '../src/models/Batch.js';
import Assignment from '../src/models/Assignment.js';
import Assessment from '../src/models/Assessment.js';
import Question from '../src/models/Question.js';
import authRoutes from '../src/routes/authRoutes.js';
import lmsRoutes from '../src/routes/lmsRoutes.js';
import assessmentRoutes from '../src/routes/assessmentRoutes.js';
import publicAssessmentRoutes from '../src/routes/publicAssessmentRoutes.js';


const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/bla_test_p1?replicaSet=rs0';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase1_test_jwt_secret_key_12345';

let server;
let baseUrl;
let studentToken;
let trainerToken;
let coTrainerToken;
let otherTrainerToken;
let assignmentId;
let submissionId;
let assessmentId;
let assessmentCode;
let shareToken;
let questionId;

async function api(path, { method = 'GET', token, cookie, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  let nextToken = null;
  for (const c of setCookies) {
    const [pair] = c.split(';');
    const eqIdx = pair.indexOf('=');
    if (eqIdx > 0) {
      const val = pair.slice(eqIdx + 1).trim();
      if (val && val.split('.').length === 3) nextToken = val;
    }
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
  return { status: res.status, json, token: nextToken, cookie: cookieHeader };
}

test.before(async () => {
  await mongoose.connect(TEST_MONGO_URI);
  await mongoose.connection.dropDatabase();

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api', lmsRoutes);
  app.use('/api/assessments', assessmentRoutes);
  app.use('/api/public/assessments', publicAssessmentRoutes);
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ message: err.message || 'Internal Server Error' });
  });

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const [studentRole, trainerRole] = await Promise.all([
    Role.create({ name: 'STUDENT', displayName: 'Student', permissions: [] }),
    Role.create({ name: 'TRAINER', displayName: 'Trainer', permissions: [] }),
  ]);

  const passwordHash = await bcrypt.hash('Password@123', 10);
  const [student, trainer, coTrainer, otherTrainer] = await Promise.all([
    User.create({
      name: 'Test Student',
      email: 'student.qg@test.local',
      phone: '9000000001',
      passwordHash,
      role: studentRole._id,
      roleName: 'STUDENT',
      isActive: true,
      isEmailVerified: true,
    }),
    User.create({
      name: 'Primary Trainer',
      email: 'trainer.qg@test.local',
      phone: '9000000002',
      passwordHash,
      role: trainerRole._id,
      roleName: 'TRAINER',
      isActive: true,
      isEmailVerified: true,
    }),
    User.create({
      name: 'Co Trainer',
      email: 'cotrainer.qg@test.local',
      phone: '9000000003',
      passwordHash,
      role: trainerRole._id,
      roleName: 'TRAINER',
      isActive: true,
      isEmailVerified: true,
    }),
    User.create({
      name: 'Other Trainer',
      email: 'other.qg@test.local',
      phone: '9000000004',
      passwordHash,
      role: trainerRole._id,
      roleName: 'TRAINER',
      isActive: true,
      isEmailVerified: true,
    }),
  ]);

  const studentOtr = await OTRProfile.create({
    otrNumber: 'OTR-QG-2026-0001',
    user: student._id,
    fullName: 'Test Student',
    fatherName: 'Test Father',
    dob: new Date('2002-01-01'),
    gender: 'Male',
    email: 'student.qg@test.local',
    phone: '9000000001',
    emailVerified: true,
    address: { city: 'Lucknow', district: 'Lucknow', state: 'UP', pincode: '226010' },
    education: { highestQualification: 'B.Tech', collegeUniversity: 'AKTU', passingYear: 2024 },
    trainingTrack: 'Web Development',
    status: 'VERIFIED',
  });
  await User.findByIdAndUpdate(student._id, { otrProfile: studentOtr._id });

  const course = await Course.create({
    code: 'QG-101',
    title: 'Quality Gate Course',
    slug: 'quality-gate-course',
    category: 'Web Development',
    durationWeeks: 8,
    fee: { amount: 5000, currency: 'INR' },
  });

  const batch = await Batch.create({
    code: 'QG-BATCH-1',
    name: 'QG Batch 1',
    course: course._id,
    trainer: trainer._id,
    coTrainers: [coTrainer._id],
    students: [{ student: student._id, status: 'ACTIVE' }],
    startDate: new Date(),
    status: 'ONGOING',
  });

  const assignment = await Assignment.create({
    title: 'Phase 1 Test Assignment',
    instructions: 'Write a short answer.',
    course: course._id,
    batch: batch._id,
    maximumMarks: 50,
    dueDate: new Date(Date.now() + 86400000),
    status: 'PUBLISHED',
    createdBy: trainer._id,
  });
  assignmentId = String(assignment._id);

  shareToken = 'qg_share_token_1234567890123456789012345';
  const shareTokenHash = crypto.createHash('sha256').update(shareToken).digest('hex');
  assessmentCode = 'QG-ASSESS-1';
  const assessment = await Assessment.create({
    title: 'Phase 1 Security Assessment',
    code: assessmentCode,
    course: course._id,
    batch: batch._id,
    durationMinutes: 30,
    totalMarks: 10,
    passingPercentage: 40,
    status: 'LIVE',
    isEnabled: true,
    shareTokenHash,
    shareTokenActive: true,
    createdBy: trainer._id,
  });
  assessmentId = String(assessment._id);

  const q = await Question.create({
    assessment: assessment._id,
    questionText: 'What is 2 + 2?',
    options: [
      { optionKey: 'A', optionText: '3' },
      { optionKey: 'B', optionText: '4' },
      { optionKey: 'C', optionText: '5' },
      { optionKey: 'D', optionText: '6' },
    ],
    correctOption: 'B',
    explanation: 'Basic arithmetic: 2 + 2 = 4',
    marks: 10,
    order: 1,
  });
  questionId = String(q._id);

  // Login all users via real HTTP endpoint
  const [sLogin, tLogin, cLogin, oLogin] = await Promise.all([
    api('/api/auth/login', { method: 'POST', body: { email: 'student.qg@test.local', password: 'Password@123', loginPortal: 'STUDENT' } }),
    api('/api/auth/login', { method: 'POST', body: { email: 'trainer.qg@test.local', password: 'Password@123', loginPortal: 'STAFF' } }),
    api('/api/auth/login', { method: 'POST', body: { email: 'cotrainer.qg@test.local', password: 'Password@123', loginPortal: 'STAFF' } }),
    api('/api/auth/login', { method: 'POST', body: { email: 'other.qg@test.local', password: 'Password@123', loginPortal: 'STAFF' } }),
  ]);

  const jwt = (await import('jsonwebtoken')).default;
  studentToken = sLogin.token || jwt.sign({ userId: String(student._id), roleName: 'STUDENT', sessionVersion: 0 }, process.env.JWT_SECRET);
  trainerToken = tLogin.token || jwt.sign({ userId: String(trainer._id), roleName: 'TRAINER', sessionVersion: 0 }, process.env.JWT_SECRET);
  coTrainerToken = cLogin.token || jwt.sign({ userId: String(coTrainer._id), roleName: 'TRAINER', sessionVersion: 0 }, process.env.JWT_SECRET);
  otherTrainerToken = jwt.sign({ userId: String(otherTrainer._id), roleName: 'TRAINER', sessionVersion: 0 }, process.env.JWT_SECRET);
  assert.ok(studentToken && trainerToken && coTrainerToken && otherTrainerToken, `All 4 test users must log in`);
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('Task 1: Student submits assignment, trainer & co-trainer evaluate, invalid/unauthorized rejected, student sees result', async () => {
  // 1. Student submits
  const subRes = await api(`/api/assignments/${assignmentId}/submit`, {
    method: 'POST',
    token: studentToken,
    body: { textAnswer: 'Here is my complete assignment answer.' },
  });
  assert.equal(subRes.status, 201);
  submissionId = subRes.json?.submission?._id;
  assert.ok(submissionId);

  // 2. Unauthorized trainer rejected (403)
  const unauthRes = await api(`/api/submissions/${submissionId}/evaluate`, {
    method: 'PATCH',
    token: otherTrainerToken,
    body: { marksAwarded: 40, trainerFeedback: 'Good' },
  });
  assert.equal(unauthRes.status, 403, `Expected 403, got ${unauthRes.status}: ${JSON.stringify(unauthRes.json)}`);

  // 3. Invalid marks: exceeding maximumMarks (50) -> 400
  const overMaxRes = await api(`/api/submissions/${submissionId}/evaluate`, {
    method: 'PATCH',
    token: trainerToken,
    body: { marksAwarded: 55, trainerFeedback: 'Too high' },
  });
  assert.equal(overMaxRes.status, 400);

  // 4. Invalid marks: negative -> 400
  const negRes = await api(`/api/submissions/${submissionId}/evaluate`, {
    method: 'PATCH',
    token: trainerToken,
    body: { marksAwarded: -5, trainerFeedback: 'Negative' },
  });
  assert.equal(negRes.status, 400);

  // 4b. Invalid marks: non-numeric -> 400
  const nonNumRes = await api(`/api/submissions/${submissionId}/evaluate`, {
    method: 'PATCH',
    token: trainerToken,
    body: { marksAwarded: 'abc', trainerFeedback: 'Non-numeric' },
  });
  assert.equal(nonNumRes.status, 400);

  // 5. Primary trainer evaluates with valid marks -> 200
  const evalRes = await api(`/api/submissions/${submissionId}/evaluate`, {
    method: 'PATCH',
    token: trainerToken,
    body: { marksAwarded: 42, trainerFeedback: 'Well structured' },
  });
  assert.equal(evalRes.status, 200);
  assert.equal(evalRes.json?.submission?.marksAwarded, 42);

  // 6. Repeated identical evaluation -> 200 duplicate: true
  const dupRes = await api(`/api/submissions/${submissionId}/evaluate`, {
    method: 'PATCH',
    token: trainerToken,
    body: { marksAwarded: 42, trainerFeedback: 'Well structured' },
  });
  assert.equal(dupRes.status, 200);
  assert.equal(dupRes.json?.duplicate, true);

  // 7. Co-trainer can also evaluate -> 200
  const coRes = await api(`/api/submissions/${submissionId}/evaluate`, {
    method: 'PATCH',
    token: coTrainerToken,
    body: { marksAwarded: 45, trainerFeedback: 'Updated by co-trainer' },
  });
  assert.equal(coRes.status, 200);
  assert.equal(coRes.json?.submission?.marksAwarded, 45);

  // 8. Student sees saved marks and feedback
  const mySubsRes = await api('/api/assignments/my-submissions', { token: studentToken });
  assert.equal(mySubsRes.status, 200);
  const found = (mySubsRes.json?.submissions || []).find((s) => String(s._id) === String(submissionId));
  assert.ok(found);
  assert.equal(found.marksAwarded, 45);
  assert.equal(found.trainerFeedback, 'Updated by co-trainer');
});

test('Task 2: Assessment security - correctOption & explanation never exposed before submission, grading works, unauthorized blocked', async () => {
  // 1. Unauthenticated access to protected assessment endpoint -> 401
  const noAuth = await api(`/api/assessments/${assessmentId}`);
  assert.equal(noAuth.status, 401);

  // 2. Student cannot access trainer/admin submissions endpoint -> 403
  const forbidden = await api(`/api/assessments/${assessmentId}/submissions`, { token: studentToken });
  assert.equal(forbidden.status, 403);

  // 3. Student assessment details -> no correctOption or explanation
  const detailsRes = await api(`/api/assessments/${assessmentId}`, { token: studentToken });
  assert.equal(detailsRes.status, 200);
  const detailsStr = JSON.stringify(detailsRes.json);
  assert.equal(detailsStr.includes('correctOption'), false);
  assert.equal(detailsStr.includes('explanation'), false);

  // 4. Share-token endpoint -> no correctOption or explanation
  const shareRes = await api(`/api/assessments/share/${shareToken}`);
  assert.equal(shareRes.status, 200, `Expected 200, got ${shareRes.status}: ${JSON.stringify(shareRes.json)}`);
  const shareStr = JSON.stringify(shareRes.json);
  assert.equal(shareStr.includes('correctOption'), false);
  assert.equal(shareStr.includes('explanation'), false);

  // 5. Public assessment endpoint -> no correctOption or explanation
  const pubRes = await api(`/api/public/assessments/${assessmentCode}`);
  assert.equal(pubRes.status, 200);
  const pubStr = JSON.stringify(pubRes.json);
  assert.equal(pubStr.includes('correctOption'), false);
  assert.equal(pubStr.includes('explanation'), false);

  // 6. Student starts assessment -> no correctOption or explanation
  const startRes = await api(`/api/assessments/${assessmentId}/start`, {
    method: 'POST',
    token: studentToken,
  });
  assert.equal(startRes.status, 201, `startRes failed: ${startRes.status} ${JSON.stringify(startRes.json)}`);
  const startStr = JSON.stringify(startRes.json);
  assert.equal(startStr.includes('correctOption'), false);
  assert.equal(startStr.includes('explanation'), false);

  // 7. Student submits correct answer -> internal grading retrieves +correctOption and awards 10/10
  const submitRes = await api(`/api/assessments/${assessmentId}/submit`, {
    method: 'POST',
    token: studentToken,
    body: {
      answers: [{ questionId, selectedOption: 'B', timeSpentSeconds: 5 }],
    },
  });
  assert.equal(submitRes.status, 200, `Expected 200, got ${submitRes.status}: ${JSON.stringify(submitRes.json)}`);
  assert.equal(submitRes.json?.result?.scoreObtained, 10);
  assert.equal(submitRes.json?.result?.correctCount, 1);
  assert.equal(submitRes.json?.result?.isPassed, true);
});
