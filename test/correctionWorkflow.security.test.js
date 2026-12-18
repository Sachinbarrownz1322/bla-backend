import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

function read(relativePath) {
  return fs.readFileSync(path.resolve(relativePath), 'utf8');
}

test('HR and Admin approval routes preserve role separation', () => {
  const batchRoute = read('src/routes/batchRoutes.js');
  const courseRoute = read('src/routes/courseRoutes.js');
  assert.match(batchRoute, /authorizeRoles\('SUPER_ADMIN', 'ADMIN', 'HR'\)/);
  assert.match(batchRoute, /router\.patch\('\/:id\/approval'/);
  assert.match(courseRoute, /authorizeRoles\('SUPER_ADMIN', 'ADMIN', 'TRAINER', 'HR'\)/);
  assert.match(courseRoute, /router\.patch\('\/:id\/approval'/);
});

test('Batch and course models include approval audit fields', () => {
  const batchModel = read('src/models/Batch.js');
  const courseModel = read('src/models/Course.js');
  for (const source of [batchModel, courseModel]) {
    assert.match(source, /approvalStatus/);
    assert.match(source, /approvedBy/);
    assert.match(source, /approvedAt/);
    assert.match(source, /rejectionReason/);
  }
});

test('HR document routes and assessment creation permissions are explicit', () => {
  const adminRoute = read('src/routes/adminRoutes.js');
  const assessmentRoute = read('src/routes/assessmentRoutes.js');
  assert.match(adminRoute, /authorizeRoles\('SUPER_ADMIN', 'ADMIN', 'HR'\)/);
  assert.match(adminRoute, /\/documents\/:id\/download/);
  assert.match(assessmentRoute, /authorizeRoles\('ADMIN', 'SUPER_ADMIN', 'TRAINER', 'HR'\)/);
});

