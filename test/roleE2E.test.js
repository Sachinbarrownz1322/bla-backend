import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { User } from '../src/models/User.js';
import { Role } from '../src/models/Role.js';
import { authorizeRoles } from '../src/middleware/rbac.js';

const QA_DB_URI = 'mongodb://127.0.0.1:27017/bla_qa_roles_e2e?replicaSet=rs0';

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (data) => { res.body = data; return res; };
  return res;
}

test('QA Provisioning & RBAC Verification: STUDENT, HR, TRAINER', async (t) => {
  await mongoose.connect(QA_DB_URI);
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const passwordHash = await bcrypt.hash('QaTest@12345', 10);
  const roles = {};
  for (const name of ['STUDENT', 'HR', 'TRAINER']) {
    roles[name] = await Role.create({ name, displayName: name, description: `QA ${name}` });
  }

  const student = await User.create({
    name: 'QA Student',
    email: 'qa.student@bla.local',
    phone: '9000000001',
    passwordHash,
    role: roles.STUDENT._id,
    roleName: 'STUDENT',
    isActive: true,
  });

  const hr = await User.create({
    name: 'QA HR',
    email: 'qa.hr@bla.local',
    phone: '9000000002',
    passwordHash,
    role: roles.HR._id,
    roleName: 'HR',
    isActive: true,
  });

  const trainer = await User.create({
    name: 'QA Trainer',
    email: 'qa.trainer@bla.local',
    phone: '9000000003',
    passwordHash,
    role: roles.TRAINER._id,
    roleName: 'TRAINER',
    isActive: true,
  });

  assert.equal(await bcrypt.compare('QaTest@12345', student.passwordHash), true);
  assert.equal(await bcrypt.compare('QaTest@12345', hr.passwordHash), true);
  assert.equal(await bcrypt.compare('QaTest@12345', trainer.passwordHash), true);

  // HR allowed on certificate issuance; STUDENT & TRAINER rejected (403)
  const hrCertGate = authorizeRoles('ADMIN', 'SUPER_ADMIN', 'HR');
  let nextCalled = false;
  hrCertGate({ user: hr }, mockRes(), () => { nextCalled = true; });
  assert.equal(nextCalled, true, 'HR must pass certificate issuance gate');

  const studentRes = mockRes();
  hrCertGate({ user: student }, studentRes, () => {});
  assert.equal(studentRes.statusCode, 403, 'STUDENT must receive 403 on HR/Admin certificate issuance');

  const trainerRes = mockRes();
  hrCertGate({ user: trainer }, trainerRes, () => {});
  assert.equal(trainerRes.statusCode, 403, 'TRAINER must receive 403 on HR/Admin certificate issuance');

  // Admin-only gate rejects HR, STUDENT, TRAINER (403)
  const adminOnlyGate = authorizeRoles('ADMIN', 'SUPER_ADMIN');
  for (const u of [hr, student, trainer]) {
    const r = mockRes();
    adminOnlyGate({ user: u }, r, () => {});
    assert.equal(r.statusCode, 403, `${u.roleName} must receive 403 on Admin-only routes`);
  }
});
