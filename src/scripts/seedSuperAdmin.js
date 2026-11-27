import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { Role } from '../models/Role.js';
import { User } from '../models/User.js';
import { hashPassword } from '../utils/password.js';
import { seedRoles } from './seedRoles.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

async function seedSuperAdmin() {
  await connectDB();
  await seedRoles();

  const superAdminRole = await Role.findOne({ name: 'SUPER_ADMIN', isActive: true });
  if (!superAdminRole) {
    throw new Error('SUPER_ADMIN role not found');
  }

  const email = 'superadmin@barrownz.in';
  const passwordHash = await hashPassword('Ramadmin@1234');

  const existing = await User.findOne({ email });
  if (existing) {
    existing.passwordHash = passwordHash;
    existing.role = superAdminRole._id;
    existing.roleName = 'SUPER_ADMIN';
    existing.isActive = true;
    existing.failedLoginAttempts = 0;
    existing.lockUntil = null;
    await existing.save();
    console.log('SUPER_ADMIN account updated cleanly.');
  } else {
    await User.create({
      name: 'Super Administrator',
      email,
      phone: '9076760009',
      passwordHash,
      role: superAdminRole._id,
      roleName: 'SUPER_ADMIN',
      isActive: true,
      isEmailVerified: true,
    });
    console.log('SUPER_ADMIN account created cleanly.');
  }

  await mongoose.disconnect();
}

seedSuperAdmin()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Failed to seed SUPER_ADMIN:', err.message);
    process.exit(1);
  });
