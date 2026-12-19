import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Certificate } from '../src/models/Certificate.js';
import { Assessment } from '../src/models/Assessment.js';
import { User } from '../src/models/User.js';
import {
  CERTIFICATE_TYPES,
  resolveCertificateTemplate,
} from '../src/utils/certificateTemplates.js';
import { verifyCertificatePublic } from '../src/controllers/certificateController.js';

const QA_DB_URI = process.env.CERTIFICATE_TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/?replicaSet=rs0';

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (data) => { res.body = data; return res; };
  return res;
}

test('Isolated QA DB: 9-category template resolution, public verification & security', async (t) => {
  await mongoose.connect(QA_DB_URI, { dbName: 'bla_qa_cert_acceptance' });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const student = await User.create({
    name: 'QA Student',
    email: 'qa.student@example.com',
    phone: '9876543210',
    passwordHash: 'hashed_password_placeholder',
    role: new mongoose.Types.ObjectId(),
    roleName: 'STUDENT',
    isActive: true,
  });

  const requiredNine = [
    'TRAINING_COMPLETION',
    'INTERNSHIP',
    'ASSESSMENT_PARTICIPATION',
    'MERIT',
    'ACHIEVEMENT',
    'WORKSHOP',
    'WORKSHOP_PARTICIPATION',
    'INDUSTRIAL_VISIT',
    'SEMINAR_PARTICIPATION',
  ];

  for (const type of requiredNine) {
    assert.ok(CERTIFICATE_TYPES.includes(type), `${type} must be in CERTIFICATE_TYPES`);
    const resolved = resolveCertificateTemplate(null, {
      studentName: student.name,
      courseName: 'MERN Stack',
      trainingDuration: '7 days',
      startDate: '2026-06-01',
      endDate: '2026-06-07',
      assessmentName: 'QA Assessment',
      workshopName: 'QA Workshop',
      seminarName: 'QA Seminar',
      eventTopic: 'QA Industrial Visit',
      eventDate: '2026-06-10',
      score: '95%',
      grade: 'A+',
      issueDate: '2026-06-11',
      certificateId: `BLA-QA-${type}`,
    }, type);

    assert.ok(!JSON.stringify(resolved).includes('undefined'), `${type} resolved template must not contain undefined`);
    assert.ok(!JSON.stringify(resolved).includes('{{'), `${type} resolved template must not contain unreplaced placeholders`);

    await Certificate.create({
      certificateId: `BLA-QA-${type}`,
      studentName: student.name,
      studentEmail: student.email,
      user: student._id,
      courseTitle: ['TRAINING_COMPLETION', 'INTERNSHIP'].includes(type) ? 'MERN Stack' : '',
      duration: ['TRAINING_COMPLETION', 'INTERNSHIP'].includes(type) ? '7 days' : '',
      trainingStartDate: ['TRAINING_COMPLETION', 'INTERNSHIP'].includes(type) ? new Date('2026-06-01') : null,
      trainingEndDate: ['TRAINING_COMPLETION', 'INTERNSHIP'].includes(type) ? new Date('2026-06-07') : null,
      certificateType: type,
      gradeOrScore: ['MERIT', 'ACHIEVEMENT'].includes(type) ? 'A+ (95%)' : '',
      category: 'QA Category',
      templateConfig: resolved,
      issueDate: new Date('2026-06-11'),
    });

    const req = { params: { certificateId: `BLA-QA-${type}` } };
    const res = mockRes();
    await verifyCertificatePublic(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.verified, true);
    assert.equal(res.body.certificate.category, 'QA Category');
    assert.equal(res.body.certificate.studentEmail, undefined, 'Must not expose studentEmail publicly');
    if (['MERIT', 'ACHIEVEMENT'].includes(type)) {
      assert.equal(res.body.certificate.gradeOrScore, 'A+ (95%)');
    }
    if (['TRAINING_COMPLETION', 'INTERNSHIP'].includes(type)) {
      assert.equal(res.body.certificate.duration, '7 days');
    }
  }

  // Revoked certificate check
  await Certificate.updateOne(
    { certificateId: 'BLA-QA-MERIT' },
    { $set: { isRevoked: true, revocationReason: 'QA Revocation Test' } }
  );
  const revokedRes = mockRes();
  await verifyCertificatePublic({ params: { certificateId: 'BLA-QA-MERIT' } }, revokedRes, (err) => { throw err; });
  assert.equal(revokedRes.body.verified, false);
  assert.equal(revokedRes.body.certificate.isRevoked, true);

  // Missing certificate check
  const missingRes = mockRes();
  await verifyCertificatePublic({ params: { certificateId: 'BLA-NON-EXISTENT' } }, missingRes, (err) => { throw err; });
  assert.equal(missingRes.statusCode, 404);

  // Assessment certificateConfig persistence check
  const assessment = await Assessment.create({
    title: 'QA Final Exam',
    code: 'QAEXAM01',
    createdBy: student._id,
    certificateConfig: {
      enabled: true,
      certificateType: 'ASSESSMENT_PARTICIPATION',
      title: 'Certificate of Participation',
    },
  });
  assert.equal(assessment.certificateConfig.enabled, true);
  assert.equal(assessment.certificateConfig.certificateType, 'ASSESSMENT_PARTICIPATION');
});
