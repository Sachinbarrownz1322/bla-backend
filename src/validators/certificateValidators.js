import { z } from 'zod';
import { addCertificateIssueRefinements, certificateEventDataSchema, certificateTypeSchema } from './certificateInputValidation.js';

const objectIdSchema = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, 'Invalid ObjectId');

export const sendCertificateOtpSchema = z.object({
  email: z.string().trim().email('Valid student email is required').toLowerCase(),
  studentName: z.string().trim().max(120).optional().default('Student'),
});

export const verifyCertificateOtpSchema = z.object({
  email: z.string().trim().email('Valid student email is required').toLowerCase(),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
});

export const issueCertificateSchema = z.object({
  certificateId: z.string().trim().min(3).max(60).optional().or(z.literal('')),
  studentId: objectIdSchema.nullable().optional(),
  studentName: z.string().trim().min(2).max(120).optional(),
  studentEmail: z.string().trim().email().toLowerCase().optional(),
  studentCustomId: z.string().trim().max(60).optional().default(''),
  courseId: objectIdSchema.nullable().optional(),
  courseTitle: z.string().trim().min(2).max(160).optional(),
  otp: z.string().trim().regex(/^\d{6}$/, '6-digit student OTP is required').optional(),
  batchId: objectIdSchema.nullable().optional(),
  assessmentId: objectIdSchema.nullable().optional(),
  submissionId: objectIdSchema.nullable().optional(),
  certificateType: certificateTypeSchema.default('TRAINING_COMPLETION'),
  gradeOrScore: z.string().trim().max(60).optional().default(''),
  issueDate: z.string().date().optional(),
  trainingStartDate: z.string().date().nullable().optional(),
  trainingEndDate: z.string().date().nullable().optional(),
  duration: z.string().trim().max(100).optional().default(''),
  category: z.string().trim().max(80).optional(),
  eventData: certificateEventDataSchema,
  themeConfig: z.record(z.any()).nullable().optional(),
  templateConfig: z.record(z.any()).nullable().optional(),
  allowAdditional: z.boolean().optional().default(false),
}).superRefine((v, context) => {
  if (v.trainingStartDate && v.trainingEndDate && new Date(`${v.trainingEndDate}T00:00:00.000Z`) < new Date(`${v.trainingStartDate}T00:00:00.000Z`)) {
    context.addIssue({ code: 'custom', path: ['trainingEndDate'], message: 'Training end date cannot be earlier than start date.' });
  }
  addCertificateIssueRefinements(v, context);
});

export const revokeCertificateSchema = z.object({
  isRevoked: z.boolean(),
  revocationReason: z.string().trim().max(300).optional().default(''),
});

export const updateCertificateSchema = z.object({
  studentName: z.string().trim().min(2).max(120).optional(),
  studentEmail: z.string().trim().email().toLowerCase().optional().or(z.literal('')),
  studentCustomId: z.string().trim().max(60).optional(),
  courseTitle: z.string().trim().min(2).max(160).optional(),
  certificateType: z
    .enum(['TRAINING_COMPLETION', 'INTERNSHIP', 'WORKSHOP', 'INDUSTRIAL_VISIT', 'MERIT'])
    .optional(),
  gradeOrScore: z.string().trim().min(1).max(30).optional(),
  duration: z.string().trim().max(100).optional(),
  trainingStartDate: z.string().nullable().optional(),
  trainingEndDate: z.string().nullable().optional(),
  issueDate: z.string().optional(),
  studentStream: z.string().trim().max(80).optional(),
  studentCollege: z.string().trim().max(160).optional(),
});
