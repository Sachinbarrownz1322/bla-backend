import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';

import { User } from '../src/models/User.js';
import { Role } from '../src/models/Role.js';
import { Course } from '../src/models/Course.js';
import { Certificate } from '../src/models/Certificate.js';
import { CertificateSettings } from '../src/models/CertificateSettings.js';
import { Assessment } from '../src/models/Assessment.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { EnrollmentFee } from '../src/models/EnrollmentFee.js';
import authRoutes from '../src/routes/authRoutes.js';
import certificateRoutes from '../src/routes/certificateRoutes.js';
import assessmentRoutes from '../src/routes/assessmentRoutes.js';
import { verifyCertificatePublic } from '../src/controllers/certificateController.js';
import { hashPassword } from '../src/utils/password.js';

const QA_DB_NAME = 'bla_certificate_qa';
const QA_MONGO_URI = `mongodb://127.0.0.1:27017/${QA_DB_NAME}`;
process.env.JWT_SECRET = 'certificate_qa_only_secret_2026';
process.env.ALLOWED_ORIGINS = 'http://localhost:3000';
delete process.env.GMAIL_WEBHOOK_URL;
delete process.env.GMAIL_USER;
delete process.env.GMAIL_APP_PASSWORD;

let server;
let baseUrl;
const tokens = {};
const users = {};
let course;

async function request(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

async function login(email, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, loginPortal: email.startsWith('student@') ? 'STUDENT' : 'STAFF' }),
  });
  const cookie = response.headers.get('set-cookie') || '';
  const token = decodeURIComponent(cookie.match(/bla_token=([^;]+)/)?.[1] || '');
  assert.equal(response.status, 200, `Login failed for QA user: ${email}`);
  assert.ok(token, 'Expected auth cookie from login');
  return token;
}

test.before(async () => {
  await mongoose.connect(QA_MONGO_URI, { serverSelectionTimeoutMS: 3000 });
  assert.equal(mongoose.connection.name, QA_DB_NAME, 'Refusing to seed unless connected to the dedicated local QA database');
  await mongoose.connection.dropDatabase();
  await Certificate.syncIndexes();

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/certificates', certificateRoutes);
  app.use('/api/assessments', assessmentRoutes);
  app.get('/api/public/verify-certificate/:certificateId', verifyCertificatePublic);
  app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ success: false, message: err.message || 'Internal Server Error' }));
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const roles = {};
  for (const name of ['SUPER_ADMIN', 'ADMIN', 'HR', 'TRAINER', 'STUDENT']) {
    roles[name] = await Role.create({ name, displayName: name, permissions: [], isActive: true });
  }
  const passwordHash = await hashPassword('QA-Only-Password-2026!');
  for (const [roleName, suffix] of Object.entries({ SUPER_ADMIN: 'super', ADMIN: 'admin', HR: 'hr', TRAINER: 'trainer', STUDENT: 'student' })) {
    users[roleName] = await User.create({ name: `QA ${roleName}`, email: `${suffix}@certificate-qa.test`, phone: `98765432${String(Object.keys(users).length).padStart(2, '0')}`, passwordHash, role: roles[roleName]._id, roleName, isActive: true, isEmailVerified: true });
  }
  await User.create({ name: 'Inactive QA Student', email: 'inactive-student@certificate-qa.test', phone: '9876543299', passwordHash, role: roles.STUDENT._id, roleName: 'STUDENT', isActive: false });
  course = await Course.create({ code: 'CERT-QA-01', title: 'Certificate QA Course', slug: 'certificate-qa-course', category: 'Web Development', durationWeeks: 4, fee: { amount: 0, currency: 'INR' } });
  for (const roleName of Object.keys(users)) tokens[roleName] = await login(users[roleName].email, 'QA-Only-Password-2026!');
});

test('assessment certificateConfig create, update, read, and invalid-type validation', async () => {
  const create = await request('/api/assessments', {
    method: 'POST',
    token: tokens.ADMIN,
    body: {
      title: 'Certificate Config QA',
      code: 'CERT-CFG-QA',
      courseId: String(course._id),
      courseName: course.title,
      durationMinutes: 30,
      totalMarks: 100,
      passingPercentage: 60,
      certificateConfig: {
        enabled: true,
        template: 'BLA_PARTICIPATION_DEFAULT',
        certificateType: 'MERIT',
        title: 'Certificate of Merit',
        issuingOrganization: 'Barrownz Learning Academy',
        authorizedSignatory: 'Director, Barrownz Learning Academy',
      },
    },
  });
  assert.equal(create.status, 201, JSON.stringify(create.json));
  const assessmentId = create.json.assessment._id;
  assert.equal(create.json.assessment.certificateConfig.certificateType, 'MERIT');

  const update = await request(`/api/assessments/${assessmentId}`, {
    method: 'PATCH',
    token: tokens.ADMIN,
    body: {
      certificateConfig: {
        enabled: true,
        template: 'BLA_PARTICIPATION_DEFAULT',
        certificateType: 'ACHIEVEMENT',
        title: 'Certificate of Achievement',
        issuingOrganization: 'Barrownz Learning Academy',
        authorizedSignatory: 'Director, Barrownz Learning Academy',
      },
    },
  });
  assert.equal(update.status, 200, JSON.stringify(update.json));

  const read = await request(`/api/assessments/${assessmentId}`, { token: tokens.ADMIN });
  assert.equal(read.status, 200);
  assert.equal(read.json.assessment.certificateConfig.certificateType, 'ACHIEVEMENT');

  const persisted = await Assessment.findById(assessmentId).lean();
  assert.equal(persisted.certificateConfig.certificateType, 'ACHIEVEMENT');

  const invalid = await request('/api/assessments', {
    method: 'POST',
    token: tokens.ADMIN,
    body: {
      title: 'Invalid Certificate Config QA',
      code: 'CERT-CFG-INVALID',
      durationMinutes: 30,
      totalMarks: 100,
      passingPercentage: 60,
      certificateConfig: { enabled: true, certificateType: 'PARTICIPATION' },
    },
  });
  assert.equal(invalid.status, 400);
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mongoose.connection.readyState === 1) {
    assert.equal(mongoose.connection.name, QA_DB_NAME, 'Refusing cleanup outside the dedicated local QA database');
    if (process.env.CERTIFICATE_QA_KEEP_DATA !== '1') await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('manual and registered certificates are isolated, authorized, snapshotted, and verifiable', async () => {
  assert.equal(mongoose.connection.name, QA_DB_NAME);
  const studentSearch = await request('/api/certificates/students?q=QA', { token: tokens.ADMIN });
  assert.equal(studentSearch.status, 200);
  assert.deepEqual(studentSearch.json.students.map((student) => student.email), ['student@certificate-qa.test']);
  assert.deepEqual((await request('/api/certificates/students?q=inactive', { token: tokens.ADMIN })).json.students, []);
  const manual = {
    studentName: 'Manual QA Student', courseTitle: 'Manual QA Course', duration: '4 weeks',
    trainingStartDate: '2026-01-01', trainingEndDate: '2026-01-28', issueDate: '2026-02-01',
    studentEmail: 'manual@example.test', contactNumber: '9876543210', institutionName: 'QA College', remarks: 'QA only',
  };
  const disabledIssue = await request('/api/certificates/manual-student', { method: 'POST', token: tokens.ADMIN, body: manual });
  assert.equal(disabledIssue.status, 403);
  const unauthToggle = await request('/api/certificates/manual-mode', { method: 'PATCH', body: { manualStudentCertificateEnabled: true } });
  assert.equal(unauthToggle.status, 401);
  for (const role of ['TRAINER', 'STUDENT']) {
    const denied = await request('/api/certificates/manual-mode', { method: 'PATCH', token: tokens[role], body: { manualStudentCertificateEnabled: true } });
    assert.equal(denied.status, 403, `${role} cannot enable manual mode`);
    assert.equal((await request('/api/certificates/admin-settings', { token: tokens[role] })).status, 403, `${role} cannot manage certificate settings`);
    assert.equal((await request('/api/certificates/template', { method: 'PUT', token: tokens[role], body: { templateConfig: {} } })).status, 403, `${role} cannot update templates`);
  }
  const hrIssue = await request('/api/certificates', {
    method: 'POST',
    token: tokens.HR,
    body: {
      studentId: String(users.STUDENT._id),
      courseId: String(course._id),
      certificateType: 'MERIT',
      gradeOrScore: '92%',
      issueDate: '2026-02-01',
      eventData: { assessmentName: 'QA Assessment', eventDate: '2026-01-31', score: '92%', grade: 'A' },
    },
  });
  assert.equal(hrIssue.status, 201);
  const hrIssuedCert = hrIssue.json.certificate;
  const meritVerify = await request(`/api/public/verify-certificate/${hrIssuedCert.certificateId}`);
  assert.equal(meritVerify.status, 200);
  assert.equal(meritVerify.json.certificate.gradeOrScore, '92%');

  const enabled = await request('/api/certificates/manual-mode', { method: 'PATCH', token: tokens.ADMIN, body: { manualStudentCertificateEnabled: true } });
  assert.equal(enabled.status, 200);
  assert.equal(enabled.json.settings.manualStudentCertificateEnabled, true);
  assert.equal(String(enabled.json.settings.manualModeUpdatedBy), String(users.ADMIN._id));
  assert.ok(enabled.json.settings.manualModeUpdatedAt);
  assert.ok(await AuditLog.exists({ action: 'MANUAL_STUDENT_CERTIFICATE_MODE_CHANGED', actor: users.ADMIN._id }));

  const template = {
    heading: 'QA CERTIFICATE', organizationName: 'BLA QA', subtitle: 'COMPLETION',
    introductoryStatement: 'Presented to {{studentName}}',
    completionStatement: 'completed {{courseName}} for {{trainingDuration}}',
    footerText: 'Training dates {{startDate}} to {{endDate}}',
    courseWording: '{{courseName}}', closingMessage: 'Issued on {{issueDate}} · {{certificateId}} · {{qrCode}}',
    signatureDesignation: 'QA Signatory', websiteText: 'qa.example.test',
  };
  const savedTemplate = await request('/api/certificates/template', { method: 'PUT', token: tokens.ADMIN, body: { templateConfig: template } });
  assert.equal(savedTemplate.status, 200);
  const settingsRead = await request('/api/certificates/admin-settings', { token: tokens.ADMIN });
  assert.equal(settingsRead.json.settings.templateConfig.heading, 'QA CERTIFICATE');
  assert.equal(settingsRead.json.settings.templateVersion, 2);

  const beforeUsers = await User.countDocuments();
  const beforeEnrollments = await EnrollmentFee.countDocuments();
  const missing = await request('/api/certificates/manual-student', { method: 'POST', token: tokens.ADMIN, body: { ...manual, studentName: '' } });
  assert.equal(missing.status, 400);
  const badDates = await request('/api/certificates/manual-student', { method: 'POST', token: tokens.ADMIN, body: { ...manual, trainingStartDate: '2026-02-01', trainingEndDate: '2026-01-01' } });
  assert.equal(badDates.status, 400);
  const manualIssued = await request('/api/certificates/manual-student', { method: 'POST', token: tokens.ADMIN, body: manual });
  assert.equal(manualIssued.status, 201, JSON.stringify(manualIssued.json));
  const manualCert = manualIssued.json.certificate;
  assert.equal(manualCert.sourceType, 'MANUAL_STUDENT_CERTIFICATE');
  assert.equal(manualCert.user, null);
  assert.equal(manualCert.course, null);
  assert.equal(manualCert.issuedContentSnapshot.templateConfig.introductoryStatement, 'Presented to Manual QA Student');
  assert.equal(manualCert.issuedContentSnapshot.templateConfig.completionStatement, 'completed Manual QA Course for 4 weeks');
  assert.equal(manualCert.issuedContentSnapshot.templateConfig.footerText, 'Training dates 2026-01-01 to 2026-01-28');
  assert.match(manualCert.issuedContentSnapshot.templateConfig.closingMessage, new RegExp(manualCert.certificateId));
  assert.match(manualCert.issuedContentSnapshot.templateConfig.closingMessage, /Issued on 2026-02-01/);
  assert.match(manualCert.issuedContentSnapshot.templateConfig.closingMessage, /http:\/\/localhost:3000\/Home\/VerifyCertificate\?id=/);
  assert.equal(String(manualCert.issuedBy), String(users.ADMIN._id));
  assert.ok(manualCert.createdAt);
  assert.equal(await User.countDocuments(), beforeUsers, 'Manual issue must not create an LMS user');
  assert.equal(await EnrollmentFee.countDocuments(), beforeEnrollments, 'Manual issue must not create an enrollment');
  assert.ok(await AuditLog.exists({ action: 'MANUAL_STUDENT_CERTIFICATE_ISSUED', targetId: String(manualCert._id) }));
  const duplicateManual = await request('/api/certificates/manual-student', { method: 'POST', token: tokens.ADMIN, body: manual });
  assert.equal(duplicateManual.status, 409);

  const registeredDenied = await request('/api/certificates', { method: 'POST', token: tokens.ADMIN, body: { studentId: String(users.HR._id), courseId: String(course._id) } });
  assert.equal(registeredDenied.status, 400);
  for (const role of ['TRAINER', 'STUDENT']) {
    const manualDenied = await request('/api/certificates/manual-student', { method: 'POST', token: tokens[role], body: manual });
    assert.equal(manualDenied.status, 403, `${role} cannot issue manual certificates`);
    const denied = await request('/api/certificates', { method: 'POST', token: tokens[role], body: { studentId: String(users.STUDENT._id), courseId: String(course._id) } });
    assert.equal(denied.status, 403, `${role} cannot issue registered certificates`);
  }
  const registered = await request('/api/certificates', { method: 'POST', token: tokens.ADMIN, body: {
    studentId: String(users.STUDENT._id), courseId: String(course._id), duration: '4 weeks',
    trainingStartDate: '2026-01-01', trainingEndDate: '2026-01-28', issueDate: '2026-02-01',
  } });
  assert.equal(registered.status, 201, JSON.stringify(registered.json));
  const registeredCert = registered.json.certificate;
  assert.equal(registeredCert.sourceType, 'REGISTERED_STUDENT_CERTIFICATE');
  assert.equal(String(registeredCert.user), String(users.STUDENT._id));
  assert.equal(registeredCert.issuedContentSnapshot.templateConfig.introductoryStatement, 'Presented to QA STUDENT');

  const updatedTemplate = { ...template, heading: 'FUTURE TEMPLATE', closingMessage: 'Changed for future only' };
  const changed = await request('/api/certificates/template', { method: 'PUT', token: tokens.SUPER_ADMIN, body: { templateConfig: updatedTemplate } });
  assert.equal(changed.status, 200);
  const immutable = await request(`/api/certificates/${manualCert._id}`, { method: 'PATCH', token: tokens.ADMIN, body: { studentName: 'Changed Name' } });
  assert.equal(immutable.status, 409);
  const persistedOld = await Certificate.findById(manualCert._id).select('+issuanceFingerprint').lean();
  assert.equal(persistedOld.issuedContentSnapshot.templateConfig.title, 'QA CERTIFICATE');
  assert.equal(persistedOld.templateVersion, 2);
  assert.equal((await Certificate.findById(manualCert._id).select('+issuanceFingerprint')).issuanceFingerprint.length, 64);

  for (const cert of [manualCert, registeredCert]) {
    const verified = await request(`/api/public/verify-certificate/${cert.certificateId}`);
    assert.equal(verified.status, 200);
    assert.equal(verified.json.verified, true);
    assert.equal(verified.json.certificate.certificateId, cert.certificateId);
  }
  const revoke = await request(`/api/certificates/${manualCert._id}/revoke`, {
    method: 'PATCH',
    token: tokens.ADMIN,
    body: { isRevoked: true, revocationReason: 'QA revoked certificate verification test' },
  });
  assert.equal(revoke.status, 200);
  const revokedVerify = await request(`/api/public/verify-certificate/${manualCert.certificateId}`);
  assert.equal(revokedVerify.status, 200);
  assert.equal(revokedVerify.json.verified, false);
  assert.equal(revokedVerify.json.certificate.isRevoked, true);
  const invalidVerify = await request('/api/public/verify-certificate/NOT-A-REAL-CERT-ID');
  assert.equal(invalidVerify.status, 404);

  const disabled = await request('/api/certificates/manual-mode', { method: 'PATCH', token: tokens.SUPER_ADMIN, body: { manualStudentCertificateEnabled: false } });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.json.settings.manualStudentCertificateEnabled, false);
  assert.equal(await Certificate.countDocuments({ sourceType: 'MANUAL_STUDENT_CERTIFICATE' }), 1);
});
