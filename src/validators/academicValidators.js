import { z } from 'zod';

const COURSE_CATEGORIES = [
  'Web Development',
  'Programming Languages',
  'Digital Marketing & SEO',
  'Data Analytics & AI',
  'Design & Multimedia',
  'Database Engineering',
  'Industrial & Summer Training',
];

const BATCH_MODES = ['Classroom', 'Hybrid', 'Online Live'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const BATCH_STATUSES = ['UPCOMING', 'ONGOING', 'COMPLETED', 'ARCHIVED'];

export const createCourseSchema = z.object({
  code: z.string().trim().max(40).toUpperCase().optional().default(''),
  imageUrl: z.string().trim().max(5000000).optional().default(''),
  title: z.string().trim().min(3).max(160),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(160)
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, 'Slug must contain only lowercase letters, numbers, and hyphens'),
  category: z.enum(COURSE_CATEGORIES),
  durationWeeks: z.coerce.number().int().min(1).max(156),
  fee: z.object({
    amount: z.coerce.number().min(0),
    currency: z.string().trim().default('INR'),
  }),
  syllabusUrl: z.string().trim().optional().default(''),
  description: z.string().trim().optional().default(''),
  isActive: z.boolean().optional().default(true),
});

export const updateCourseSchema = createCourseSchema.partial();

export const createBatchSchema = z.object({
  code: z.string().trim().min(2).max(50).toUpperCase(),
  name: z.string().trim().min(2).max(150),
  course: z.string().trim().min(24, 'Valid course ID is required'),
  trainer: z.string().trim().min(24, 'Valid primary trainer ID is required'),
  coTrainers: z.array(z.string().trim().min(24)).optional().default([]),
  mode: z.enum(BATCH_MODES).optional().default('Classroom'),
  timing: z
    .object({
      startTime: z.string().trim().default('10:00 AM'),
      endTime: z.string().trim().default('12:00 PM'),
      days: z.array(z.enum(WEEKDAYS)).optional().default(['Mon', 'Wed', 'Fri']),
    })
    .optional(),
  startDate: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Valid startDate is required'),
  endDate: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), 'Valid endDate is required')
    .nullable()
    .optional(),
  maxCapacity: z.coerce.number().int().min(1).max(500).optional().default(30),
  status: z.enum(BATCH_STATUSES).optional().default('UPCOMING'),
});

export const updateBatchSchema = createBatchSchema.partial();

export const enrollStudentSchema = z
  .object({
    otrNumber: z.string().trim().toUpperCase().optional(),
    studentId: z.string().trim().optional(),
  })
  .refine((d) => Boolean(d.otrNumber || d.studentId), {
    message: 'Either otrNumber or studentId is required',
  });

export const updateEnrollmentStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'COMPLETED', 'DROPPED']),
});
