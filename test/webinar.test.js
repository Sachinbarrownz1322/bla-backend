import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Webinar } from '../src/models/Webinar.js';

test('Webinar schema validates required fields and status enum', () => {
  const invalid = new Webinar({});
  const err = invalid.validateSync();
  assert.ok(err?.errors?.title, 'title must be required');
  assert.ok(err?.errors?.date, 'date must be required');
  assert.ok(err?.errors?.startTime, 'startTime must be required');

  const badStatus = new Webinar({
    title: 'Test Webinar',
    date: new Date(),
    startTime: '10:00',
    status: 'invalid_status',
  });
  const statusErr = badStatus.validateSync();
  assert.ok(statusErr?.errors?.status, 'invalid status must fail enum validation');
});

test('adminRoutes gates /webinars behind SUPER_ADMIN and ADMIN', () => {
  const src = fs.readFileSync(path.resolve('src/routes/adminRoutes.js'), 'utf8');
  assert.ok(
    src.includes("router.use(authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN'))"),
    'adminRoutes must enforce SUPER_ADMIN/ADMIN middleware'
  );
  assert.ok(src.includes("router.get('/webinars'"), 'GET /webinars route must exist');
  assert.ok(src.includes("router.post('/webinars'"), 'POST /webinars route must exist');
  assert.ok(src.includes("router.patch('/webinars/:id'"), 'PATCH /webinars/:id route must exist');
  assert.ok(src.includes("router.delete('/webinars/:id'"), 'DELETE /webinars/:id route must exist');
});

test('courseController updateCourse enforces explicit field whitelist and trainer ownership', () => {
  const src = fs.readFileSync(path.resolve('src/controllers/courseController.js'), 'utf8');
  assert.ok(src.includes('const allowedFields = ['), 'updateCourse must use explicit allowedFields whitelist');
  assert.ok(!src.includes('$set: req.body'), 'updateCourse must never pass raw req.body to $set');
  assert.ok(
    src.includes("req.user?.roleName === 'TRAINER'"),
    'updateCourse must enforce TRAINER ownership check'
  );
});
