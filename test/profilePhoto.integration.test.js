import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

import User from '../src/models/User.js';
import Role from '../src/models/Role.js';
import accountRoutes from '../src/routes/accountRoutes.js';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/bla_test_profile_photo?replicaSet=rs0';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'profile_photo_test_secret';

let server;
let baseUrl;
let token;
let userId;
let storedRelativePath = '';

test.before(async () => {
  await mongoose.connect(TEST_MONGO_URI);
  await mongoose.connection.dropDatabase();

  const app = express();
  app.use(express.json());
  app.use('/api/account', accountRoutes);
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ success: false, message: err.message || 'Internal Server Error' });
  });

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const role = await Role.create({ name: 'HR', displayName: 'HR', permissions: [] });
  const passwordHash = await bcrypt.hash('Password@123', 10);
  const user = await User.create({
    name: 'Profile Upload HR',
    email: 'profile.hr@test.local',
    phone: '9300000001',
    passwordHash,
    role: role._id,
    roleName: 'HR',
    isActive: true,
  });
  userId = String(user._id);
  token = jwt.sign({ userId, roleName: 'HR', sessionVersion: 0 }, process.env.JWT_SECRET);
});

test.after(async () => {
  if (storedRelativePath) {
    const fullPath = path.resolve('uploads', storedRelativePath.replace(/^\/uploads\//, ''));
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  }
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('Profile photo upload persists in MongoDB and reload returns the saved URL', async () => {
  const png = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 30, g: 100, b: 180 } },
  }).png().toBuffer();

  const form = new FormData();
  form.append('photo', new Blob([png], { type: 'image/png' }), 'profile.png');

  const uploadResponse = await fetch(`${baseUrl}/api/account/profile/photo`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const uploadJson = await uploadResponse.json();
  assert.equal(uploadResponse.status, 200);
  assert.match(uploadJson.profilePhotoUrl, /^\/uploads\/profile-photos\/\d{4}-\d{2}\//);
  storedRelativePath = uploadJson.profilePhotoUrl;

  const reloaded = await User.findById(userId).lean();
  assert.equal(reloaded.profilePhotoUrl, uploadJson.profilePhotoUrl);

  const profileResponse = await fetch(`${baseUrl}/api/account/profile`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const profileJson = await profileResponse.json();
  assert.equal(profileResponse.status, 200);
  assert.equal(profileJson.profile.profilePhotoUrl, uploadJson.profilePhotoUrl);

  const fullPath = path.resolve('uploads', storedRelativePath.replace(/^\/uploads\//, ''));
  assert.equal(fs.existsSync(fullPath), true);
});
