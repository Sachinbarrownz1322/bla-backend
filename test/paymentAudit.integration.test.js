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

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/bla_test_pay_audit?replicaSet=rs0';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'pay_audit_test_jwt_secret_12345';

let server;
let baseUrl;
let adminUser;
let hrUser;
let studentUser;
let adminToken;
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
  const hrRole = await Role.create({ name: 'HR', displayName: 'HR', description: 'HR' });
  const studentRole = await Role.create({ name: 'STUDENT', displayName: 'Student', description: 'Student' });

  adminUser = await User.create({
    name: 'Audit Admin',
    email: 'audit.admin@test.local',
    phone: '9200000001',
    passwordHash,
    role: adminRole._id,
    isActive: true,
  });
  hrUser = await User.create({
    name: 'Audit HR',
    email: 'audit.hr@test.local',
    phone: '9200000002',
    passwordHash,
    role: hrRole._id,
    isActive: true,
  });
  studentUser = await User.create({
    name: 'Audit Student',
    email: 'audit.student@test.local',
    phone: '9200000003',
    passwordHash,
    role: studentRole._id,
    isActive: true,
  });

  adminToken = signToken(adminUser, 'ADMIN');
  hrToken = signToken(hrUser, 'HR');
  studentToken = signToken(studentUser, 'STUDENT');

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

test('Financial Audit: Pending/rejected discounts excluded, HR office payment, 3-term schedule, overpayment rejected, receipt content verified', async () => {
  const course = await Course.create({
    title: 'Data Analytics QA',
    code: 'DA-QA-1',
    slug: 'data-analytics-qa',
    category: 'Web Development',
    duration: '10 Weeks',
    fee: { amount: 9000, currency: 'INR' },
    createdBy: adminUser._id,
  });

  const enrollmentFee = await EnrollmentFee.create({
    enrollmentCode: 'ENR-AUDIT-0001',
    student: studentUser._id,
    course: course._id,
    baseCourseFee: 9000,
    netCourseFee: 9000,
    originalTotalPayable: 9000,
    status: 'ACTIVE',
    createdBy: adminUser._id,
  });

  // Pending discount must NOT reduce netPayable
  await FeeLedger.create({
    student: studentUser._id,
    course: course._id,
    enrollmentFee: enrollmentFee._id,
    entryType: 'PAYMENT',
    courseFee: 9000,
    totalPayable: 9000,
    amountPaid: 0,
    paymentMode: 'CASH',
    transactionRef: 'PEND-DISC-1',
    status: 'PENDING',
    recordedBy: adminUser._id,
    discountRequest: {
      status: 'PENDING',
      discountType: 'AMOUNT',
      requestedValue: 1000,
      approvedDiscountAmount: 0,
      reason: 'Pending test',
    },
  });

  const sumNoPay = await api(`/api/fees/enrollments/${enrollmentFee._id}/summary`, { token: studentToken });
  assert.equal(sumNoPay.status, 200);
  assert.equal(sumNoPay.json.summary.approvedDiscounts, 0);
  assert.equal(sumNoPay.json.summary.netPayable, 9000);
  assert.equal(sumNoPay.json.summary.outstandingBalance, 9000);

  // 3-term installment schedule (₹3,000 x 3 = ₹9,000)
  const inst3 = await api(`/api/fees/enrollments/${enrollmentFee._id}/installments`, {
    method: 'POST',
    token: hrToken,
    body: {
      installments: [
        { installmentNumber: 1, amountDue: 3000, dueDate: '2026-12-25' },
        { installmentNumber: 2, amountDue: 3000, dueDate: '2027-01-25' },
        { installmentNumber: 3, amountDue: 3000, dueDate: '2027-02-25' },
      ],
    },
  });
  assert.equal(inst3.status, 201);
  assert.equal(inst3.json.installments.length, 3);

  // HR records ₹3,000 office payment
  const hrPay = await api('/api/fees/record', {
    method: 'POST',
    token: hrToken,
    body: {
      enrollmentFeeId: enrollmentFee._id,
      studentId: studentUser._id,
      courseId: course._id,
      amountPaid: 3000,
      paymentMode: 'CASH',
      transactionRef: 'CASH-AUDIT-3000',
    },
  });
  assert.equal(hrPay.status, 201);
  const ledgerId = hrPay.json.entry._id;

  // Overpayment (> ₹6,000) must be rejected with 400
  const overPay = await api('/api/fees/record', {
    method: 'POST',
    token: adminToken,
    body: {
      enrollmentFeeId: enrollmentFee._id,
      studentId: studentUser._id,
      courseId: course._id,
      amountPaid: 7000,
      paymentMode: 'CASH',
      transactionRef: 'CASH-OVER-7000',
    },
  });
  assert.equal(overPay.status, 400);

  // Receipt HTML contains student name, transactionRef, and actual amount 3,000
  const receipt = await api(`/api/fees/receipt/${ledgerId}`, { token: studentToken });
  assert.equal(receipt.status, 200);
  const html = receipt.json.raw || JSON.stringify(receipt.json);
  assert.ok(html.includes('Audit Student'), 'Receipt must include student name');
  assert.ok(html.includes('CASH-AUDIT-3000'), 'Receipt must include transactionRef');
  assert.ok(html.includes('3,000') || html.includes('3000'), 'Receipt must include actual amount paid');

  // Failed payment must NOT reduce outstandingBalance (still 6,000)
  await FeeLedger.create({
    student: studentUser._id,
    course: course._id,
    enrollmentFee: enrollmentFee._id,
    entryType: 'PAYMENT',
    courseFee: 9000,
    totalPayable: 9000,
    amountPaid: 2000,
    paymentMode: 'UPI',
    transactionRef: 'FAIL-AUDIT-2000',
    status: 'FAILED',
    recordedBy: adminUser._id,
  });
  const sumAfterFail = await api(`/api/fees/enrollments/${enrollmentFee._id}/summary`, { token: studentToken });
  assert.equal(sumAfterFail.status, 200);
  assert.equal(sumAfterFail.json.summary.outstandingBalance, 6000);

  // REFUND_REVERSAL (₹1,000) increases outstandingBalance from 6,000 to 7,000
  await FeeLedger.create({
    student: studentUser._id,
    course: course._id,
    enrollmentFee: enrollmentFee._id,
    entryType: 'REFUND_REVERSAL',
    courseFee: 9000,
    totalPayable: 9000,
    amountPaid: 1000,
    paymentMode: 'CASH',
    transactionRef: 'REFUND-AUDIT-1000',
    status: 'PAID',
    recordedBy: adminUser._id,
  });
  const sumAfterRefund = await api(`/api/fees/enrollments/${enrollmentFee._id}/summary`, { token: studentToken });
  assert.equal(sumAfterRefund.status, 200);
  assert.equal(sumAfterRefund.json.summary.totalRefunded, 1000);
  assert.equal(sumAfterRefund.json.summary.outstandingBalance, 7000);
});
