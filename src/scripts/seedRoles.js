import { connectDB } from '../config/db.js';
import { Role } from '../models/Role.js';

const DEFAULT_ROLES = [
  {
    name: 'SUPER_ADMIN',
    displayName: 'Super Administrator',
    description: 'Full platform access including roles, permissions, and system configuration.',
    permissions: ['*'],
    isActive: true,
  },
  {
    name: 'ADMIN',
    displayName: 'Administrator',
    description: 'Manages students, OTR verification, trainers, courses, batches, assessments, and certificates.',
    permissions: [
      'users:read',
      'users:write',
      'otr:read',
      'otr:verify',
      'courses:manage',
      'batches:manage',
      'attendance:manage',
      'assessments:manage',
      'results:read',
      'certificates:manage',
      'documents:verify',
      'inquiries:manage',
      'audit:read',
    ],
    isActive: true,
  },
  {
    name: 'TRAINER',
    displayName: 'Trainer / Faculty',
    description: 'Manages assigned batches, marks attendance, and reviews student assessments.',
    permissions: [
      'batches:read:assigned',
      'students:read:assigned',
      'attendance:mark:assigned',
      'assessments:create:assigned',
      'results:read:assigned',
    ],
    isActive: true,
  },
  {
    name: 'STUDENT',
    displayName: 'Student',
    description: 'Accesses personal OTR profile, enrolled batches, attendance, online tests, and certificates.',
    permissions: [
      'profile:read:self',
      'profile:update:self',
      'otr:read:self',
      'documents:manage:self',
      'batches:read:self',
      'attendance:read:self',
      'assessments:attempt:self',
      'results:read:self',
      'certificates:read:self',
    ],
    isActive: true,
  },
];

export async function seedRoles() {
  await connectDB();
  for (const roleData of DEFAULT_ROLES) {
    await Role.findOneAndUpdate(
      { name: roleData.name },
      { $set: roleData },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  }
  const count = await Role.countDocuments();
  console.log(`Roles seeded successfully. Total roles in DB: ${count}`);
}

// Run directly when executed as CLI script
if (process.argv[1] && process.argv[1].endsWith('seedRoles.js')) {
  seedRoles()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Role seeding failed:', err.message);
      process.exit(1);
    });
}
