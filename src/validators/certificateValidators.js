import { z } from 'zod';

const objectIdSchema = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, 'Invalid ObjectId');

export const issueCertificateSchema = z.object({
  studentId: objectIdSchema,
  courseId: objectIdSchema,
  batchId: objectIdSchema.nullable().optional(),
  assessmentId: objectIdSchema.nullable().optional(),
  submissionId: objectIdSchema.nullable().optional(),
  certificateType: z
    .enum(['TRAINING_COMPLETION', 'INTERNSHIP', 'WORKSHOP', 'INDUSTRIAL_VISIT', 'MERIT'])
    .default('TRAINING_COMPLETION'),
  gradeOrScore: z.string().trim().min(1).max(30).default('A'),
  issueDate: z.string().optional(),
  category: z.string().trim().max(80).optional(),
  themeConfig: z.record(z.any()).nullable().optional(),
  templateConfig: z.record(z.any()).nullable().optional(),
});

export const revokeCertificateSchema = z.object({
  isRevoked: z.boolean(),
  revocationReason: z.string().trim().max(300).optional().default(''),
});
