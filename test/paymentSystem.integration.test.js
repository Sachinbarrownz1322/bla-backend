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
import EnrollmentFee from '../src/models/EnrollmentFee.js';
import { FeeLedger } from '../src/models/FeeLedger.js';
import feeRoutes from '../src/routes/feeRoutes.js';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/bla_test_payments?replicaSet=rs0';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'payment_qa_test_jwt_secret_12345';

let server;
let baseUrl;
let adminUser;
let studentA;
let studentB;
let trainerUser;
let adminToken;
let studentAToken;
let studentBToken;
let trainerToken;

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
  const studentRole = await Role.create({ name: 'STUDENT', displayName: 'Student', description: 'Student' });
  const trainerRole = await Role.create({ name: 'TRAINER', displayName: 'Trainer', description: 'Trainer' });

  adminUser = await User.create({
    name: 'Pay Admin',
    email: 'pay.admin@test.local',
    phone: '9100000001',
    passwordHash,
    role: adminRole._id,
    isActive: true,
  });
  studentA = await User.create({
    name: 'Pay Student A',
    email: 'pay.student.a@test.local',
    phone: '9100000002',
    passwordHash,
    role: studentRole._id,
    isActive: true,
  });
  studentB = await User.create({
    name: 'Pay Student B',
    email: 'pay.student.b@test.local',
    phone: '9100000003',
    passwordHash,
    role: studentRole._id,
    isActive: true,
  });
  trainerUser = await User.create({
    name: 'Pay Trainer',
    email: 'pay.trainer@test.local',
    phone: '9100000004',
    passwordHash,
    role: trainerRole._id,
    isActive: true,
  });

  adminToken = signToken(adminUser, 'ADMIN');
  studentAToken = signToken(studentA, 'STUDENT');
  studentBToken = signToken(studentB, 'STUDENT');
  trainerToken = signToken(trainerUser, 'TRAINER');

  const app = express();
  app.use(express.json());
  app.use('/api/fees', feeRoutes);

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

test('Payment System Integration: Discount, Installments, Office Payment, Ledger Balance, and Receipt Ownership', async () => {
  const course = await Course.create({
    title: 'MERN Stack QA',
    code: 'MERN-QA-1',
    slug: 'mern-stack-qa',
    category: 'Web Development',
    duration: '12 Weeks',
    fee: { amount: 10000, currency: 'INR' },
    createdBy: adminUser._id,
  });

  const enrollmentFee = await EnrollmentFee.create({
    enrollmentCode: 'ENR-QA-0001',
    student: studentA._id,
    course: course._id,
    baseCourseFee: 10000,
    netCourseFee: 10000,
    originalTotalPayable: 10000,
    status: 'ACTIVE',
    createdBy: adminUser._id,
  });

  // Approved 10% discount (₹1,000) in FeeLedger
  await FeeLedger.create({
    student: studentA._id,
    course: course._id,
    enrollmentFee: enrollmentFee._id,
    entryType: 'DISCOUNT_CREDIT',
    courseFee: 10000,
    totalPayable: 10000,
    amountPaid: 1000,
    paymentMode: 'CASH',
    transactionRef: 'DISC-QA-1000',
    status: 'PAID',
    recordedBy: adminUser._id,
    remarks: '10% approved discount',
  });

  // 1. Summary reflects ₹10,000 original - ₹1,000 discount = ₹9,000 netPayable
  const sum1 = await api(`/api/fees/enrollments/${enrollmentFee._id}/summary`, { token: studentAToken });
  assert.equal(sum1.status, 200);
  assert.equal(sum1.json.summary.originalTotalPayable, 10000);
  assert.equal(sum1.json.summary.approvedDiscounts, 1000);
  assert.equal(sum1.json.summary.netPayable, 9000);
  assert.equal(sum1.json.summary.outstandingBalance, 9000);

  // 2. Student B cannot access Student A's summary
  const sumOther = await api(`/api/fees/enrollments/${enrollmentFee._id}/summary`, { token: studentBToken });
  assert.equal(sumOther.status, 403);

  // 3. Student & Trainer cannot create office payment or installment schedule
  const studentRecord = await api('/api/fees/record', {
    method: 'POST',
    token: studentAToken,
    body: { enrollmentFeeId: enrollmentFee._id, amountPaid: 3500, paymentMode: 'CASH' },
  });
  assert.equal(studentRecord.status, 403);

  const trainerRecord = await api('/api/fees/record', {
    method: 'POST',
    token: trainerToken,
    body: { enrollmentFeeId: enrollmentFee._id, amountPaid: 3500, paymentMode: 'CASH' },
  });
  assert.equal(trainerRecord.status, 403);

  // 4. Admin creates 2-term installment schedule (₹4,500 + ₹4,500 = ₹9,000)
  const instRes = await api(`/api/fees/enrollments/${enrollmentFee._id}/installments`, {
    method: 'POST',
    token: adminToken,
    body: {
      installments: [
        { installmentNumber: 1, amountDue: 4500, dueDate: '2026-12-25' },
        { installmentNumber: 2, amountDue: 4500, dueDate: '2027-01-25' },
      ],
    },
  });
  assert.equal(instRes.status, 201);
  assert.equal(instRes.json.installments.length, 2);

  // 5. Admin records ₹3,500 office payment
  const payRes = await api('/api/fees/record', {
    method: 'POST',
    token: adminToken,
    body: {
      enrollmentFeeId: enrollmentFee._id,
      studentId: studentA._id,
      courseId: course._id,
      amountPaid: 3500,
      paymentMode: 'UPI',
      transactionRef: 'UPI-QA-3500',
    },
  });
  assert.equal(payRes.status, 201);
  const ledgerId = payRes.json.entry?._id || payRes.json.ledger?._id || payRes.json.payment?._id;
  assert.ok(ledgerId);

  // 6. Summary now shows ₹3,500 paid and ₹5,500 outstanding
  const sum2 = await api(`/api/fees/enrollments/${enrollmentFee._id}/summary`, { token: studentAToken });
  assert.equal(sum2.status, 200);
  assert.equal(sum2.json.summary.totalSuccessfulPayments, 3500);
  assert.equal(sum2.json.summary.outstandingBalance, 5500);

  // 7. Receipt returns 200 for Student A and blocks Student B (403)
  const receiptA = await api(`/api/fees/receipt/${ledgerId}`, { token: studentAToken });
  assert.equal(receiptA.status, 200);

  const receiptB = await api(`/api/fees/receipt/${ledgerId}`, { token: studentBToken });
  assert.equal(receiptB.status, 403);
});
