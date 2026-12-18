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
import JobApplication from '../src/models/JobApplication.js';
import cmsRoutes from '../src/routes/cmsRoutes.js';
import publicRoutes from '../src/routes/publicRoutes.js';
import careerApplicationRoutes from '../src/routes/careerApplicationRoutes.js';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/bla_test_careers?replicaSet=rs0';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase1_test_jwt_secret_key_12345';

let server;
let baseUrl;
let adminToken;
let studentToken;
let trainerToken;
let hrToken;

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
  process.env.CAREER_HR_APPLICANT_SCOPE = 'ALL';
  await mongoose.connect(TEST_MONGO_URI);
  await mongoose.connection.dropDatabase();

  const app = express();
  app.use(express.json());
  app.use('/api/cms', cmsRoutes);
  app.use('/api/public', publicRoutes);
  app.use('/api/admin/career-applications', careerApplicationRoutes);
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ message: err.message || 'Internal Server Error' });
  });

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [adminRole, studentRole, trainerRole, hrRole] = await Promise.all([
    Role.create({ name: 'ADMIN', displayName: 'Admin', permissions: [] }),
    Role.create({ name: 'STUDENT', displayName: 'Student', permissions: [] }),
    Role.create({ name: 'TRAINER', displayName: 'Trainer', permissions: [] }),
    Role.create({ name: 'HR', displayName: 'HR', permissions: [] }),
  ]);

  const passwordHash = await bcrypt.hash('Password@123', 10);
  const [adminUser, studentUser, trainerUser, hrUser] = await Promise.all([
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
    User.create({ name: 'Careers Trainer', email: 'trainer.careers@test.local', phone: '9200000003', passwordHash, role: trainerRole._id, roleName: 'TRAINER', isActive: true, isEmailVerified: true }),
    User.create({ name: 'Careers HR', email: 'hr.careers@test.local', phone: '9200000004', passwordHash, role: hrRole._id, roleName: 'HR', isActive: true, isEmailVerified: true }),
  ]);

  adminToken = jwt.sign({ userId: String(adminUser._id), roleName: 'ADMIN', sessionVersion: 0 }, process.env.JWT_SECRET);
  studentToken = jwt.sign({ userId: String(studentUser._id), roleName: 'STUDENT', sessionVersion: 0 }, process.env.JWT_SECRET);
  trainerToken = jwt.sign({ userId: String(trainerUser._id), roleName: 'TRAINER', sessionVersion: 0 }, process.env.JWT_SECRET);
  hrToken = jwt.sign({ userId: String(hrUser._id), roleName: 'HR', sessionVersion: 0 }, process.env.JWT_SECRET);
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

  // 5b. Real public application persists and associates to published job
  const applicationRes = await api('/api/public/careers/apply', {
    method: 'POST',
    body: {
      jobId,
      applicantName: 'Career Applicant',
      email: 'applicant.careers@test.local',
      phone: '9200000099',
      currentLocation: 'Lucknow',
      experience: '3 years',
      coverLetter: 'Interested in mentoring React students.',
      consentGiven: true,
    },
  });
  assert.equal(applicationRes.status, 201);
  assert.ok(applicationRes.json.applicationId);
  const persistedApplication = await JobApplication.findById(applicationRes.json.applicationId).lean();
  assert.equal(String(persistedApplication.job), String(jobId));
  assert.equal(persistedApplication.jobTitle, 'Senior React Mentor');
  const applicationId = applicationRes.json.applicationId;

  const duplicateApplication = await api('/api/public/careers/apply', {
    method: 'POST',
    body: {
      jobId,
      applicantName: 'Career Applicant',
      email: 'applicant.careers@test.local',
      phone: '9200000099',
      consentGiven: true,
    },
  });
  assert.equal(duplicateApplication.status, 409);

  // 5c. Private application-management workflow: staff access only, job link and status audit persist.
  const unauthApplications = await api('/api/admin/career-applications');
  assert.equal(unauthApplications.status, 401);
  assert.equal((await api('/api/admin/career-applications', { token: studentToken })).status, 403);
  assert.equal((await api('/api/admin/career-applications', { token: trainerToken })).status, 403);
  assert.equal((await api('/api/public/careers/applications')).status, 404, 'public callers cannot list private applications');
  const adminApplications = await api('/api/admin/career-applications?search=applicant.careers&limit=1', { token: adminToken });
  assert.equal(adminApplications.status, 200);
  assert.equal(adminApplications.json.pagination.total, 1);
  assert.equal(String(adminApplications.json.applications[0].job._id), String(jobId));
  assert.equal(adminApplications.json.applications[0].email, 'applicant.careers@test.local');
  const hrApplications = await api('/api/admin/career-applications?jobId=not-an-id', { token: hrToken });
  assert.equal(hrApplications.status, 400);
  delete process.env.CAREER_HR_APPLICANT_SCOPE;
  assert.equal((await api('/api/admin/career-applications', { token: hrToken })).status, 403, 'Missing HR scope defaults to deny');
  assert.equal((await api(`/api/admin/career-applications/${applicationId}`, { token: hrToken })).status, 403);
  assert.equal((await api(`/api/admin/career-applications/${applicationId}/status`, { method: 'PATCH', token: hrToken, body: { status: 'REVIEWED' } })).status, 403);
  process.env.CAREER_HR_APPLICANT_SCOPE = 'NONE';
  assert.equal((await api('/api/admin/career-applications', { token: hrToken })).status, 403);
  assert.equal((await api(`/api/admin/career-applications/${applicationId}`, { token: hrToken })).status, 403);
  assert.equal((await api(`/api/admin/career-applications/${applicationId}/status`, { method: 'PATCH', token: hrToken, body: { status: 'REVIEWED' } })).status, 403);
  const secondJob = await CmsJob.create({ title: 'QA Assigned Job B', slug: 'qa-assigned-job-b', status: 'DRAFT' });
  const secondApplication = await JobApplication.create({ job: secondJob._id, jobTitle: secondJob.title, applicantName: 'Second QA Applicant', email: 'second.applicant@test.local', phone: '9200000088', consentGiven: true });
  process.env.CAREER_HR_APPLICANT_SCOPE = 'ASSIGNED_JOBS';
  delete process.env.CAREER_HR_ASSIGNED_JOB_IDS;
  assert.equal((await api('/api/admin/career-applications', { token: hrToken })).status, 403);
  process.env.CAREER_HR_ASSIGNED_JOB_IDS = `${jobId},${secondJob._id}`;
  const assignedHrList = await api('/api/admin/career-applications', { token: hrToken });
  assert.equal(assignedHrList.status, 200);
  assert.equal(assignedHrList.json.pagination.total, 2);
  const jobAFilter = await api(`/api/admin/career-applications?jobId=${jobId}`, { token: hrToken });
  assert.equal(jobAFilter.json.applications.length, 1, 'Assigned job filter returns only Job A applications');
  assert.equal(String(jobAFilter.json.applications[0]._id), String(applicationId));
  const jobBFilter = await api(`/api/admin/career-applications?jobId=${secondJob._id}`, { token: hrToken });
  assert.equal(jobBFilter.json.applications.length, 1, 'Assigned job filter returns only Job B applications');
  assert.equal(String(jobBFilter.json.applications[0]._id), String(secondApplication._id));
  const assignedSearchPage = await api('/api/admin/career-applications?search=applicant.careers&page=2&limit=1', { token: hrToken });
  assert.equal(assignedSearchPage.status, 200);
  assert.equal(assignedSearchPage.json.pagination.total, 1, 'Search count remains within the assigned job scope');
  assert.equal(assignedSearchPage.json.applications.length, 0);
  assert.equal((await api(`/api/admin/career-applications?jobId=${new mongoose.Types.ObjectId()}`, { token: hrToken })).status, 403, 'Assigned HR cannot query an unassigned job');
  const assignedHrDetail = await api(`/api/admin/career-applications/${applicationId}`, { token: hrToken });
  assert.equal(assignedHrDetail.status, 200);
  const assignedHrUpdate = await api(`/api/admin/career-applications/${applicationId}/status`, { method: 'PATCH', token: hrToken, body: { status: 'REVIEWED' } });
  assert.equal(assignedHrUpdate.status, 200);
  assert.equal(assignedHrUpdate.json.application.status, 'REVIEWED');
  process.env.CAREER_HR_ASSIGNED_JOB_IDS = String(new mongoose.Types.ObjectId());
  assert.equal((await api('/api/admin/career-applications', { token: hrToken })).json.pagination.total, 0, 'Assigned HR listing excludes applications from other jobs');
  assert.equal((await api(`/api/admin/career-applications/${applicationId}`, { token: hrToken })).status, 403, 'Assigned HR cannot read an application from another job');
  const statusBeforeDeniedUpdate = await JobApplication.findById(applicationId).select('status').lean();
  assert.equal((await api(`/api/admin/career-applications/${applicationId}/status`, { method: 'PATCH', token: hrToken, body: { status: 'REJECTED' } })).status, 403, 'Assigned HR cannot update an application from another job');
  assert.equal((await JobApplication.findById(applicationId).select('status').lean()).status, statusBeforeDeniedUpdate.status, 'Denied cross-job update does not persist');
  process.env.CAREER_HR_ASSIGNED_JOB_IDS = `${jobId},invalid-job-id`;
  assert.equal((await api('/api/admin/career-applications', { token: hrToken })).status, 403, 'Malformed assignment configuration fails closed');
  assert.equal((await api('/api/admin/career-applications', { token: adminToken })).status, 200, 'Admin access is independent of HR assignment scope');
  process.env.CAREER_HR_APPLICANT_SCOPE = 'ALL';
  const hrList = await api(`/api/admin/career-applications?jobId=${jobId}`, { token: hrToken });
  assert.equal(hrList.status, 200);
  assert.equal(hrList.json.applications.length, 1);
  assert.equal((await api(`/api/admin/career-applications/${applicationId}`, { token: studentToken })).status, 403, 'Student direct detail URL is denied');
  assert.equal((await api(`/api/admin/career-applications/${applicationId}/status`, { method: 'PATCH', token: trainerToken, body: { status: 'REVIEWED' } })).status, 403, 'Trainer direct status URL is denied');
  assert.equal((await api('/api/admin/career-applications/not-an-id', { token: adminToken })).status, 400);
  assert.equal((await api(`/api/admin/career-applications/${new mongoose.Types.ObjectId()}`, { token: adminToken })).status, 404);
  const detail = await api(`/api/admin/career-applications/${applicationId}`, { token: hrToken });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.application.coverLetter, 'Interested in mentoring React students.');
  const changed = await api(`/api/admin/career-applications/${applicationId}/status`, { method: 'PATCH', token: hrToken, body: { status: 'SHORTLISTED' } });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.application.status, 'SHORTLISTED');
  assert.equal((await api(`/api/admin/career-applications/${applicationId}/status`, { method: 'PATCH', token: adminToken, body: { status: 'HIRED' } })).status, 400);
  const reloadedApplication = await JobApplication.findById(applicationId).lean();
  assert.equal(reloadedApplication.status, 'SHORTLISTED');
  assert.ok(reloadedApplication.statusChangedBy);
  assert.ok(reloadedApplication.statusChangedAt instanceof Date);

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
