import { z } from 'zod';
import { addCertificateIssueRefinements, certificateEventDataSchema, certificateThemeSchema, certificateTypeSchema } from './certificateInputValidation.js';
import { validateCertificateTemplate } from '../utils/certificateTemplates.js';

const manualStudentCertificateSchema = z.object({
  certificateId: z.string().trim().regex(/^[A-Za-z0-9_-]{3,60}$/).optional(),
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the six-digit student OTP.').optional(),
  studentName: z.string().trim().min(2).max(120),
  certificateType: certificateTypeSchema.default('TRAINING_COMPLETION'),
  courseTitle: z.string().trim().min(2).max(160).optional().or(z.literal('')),
  duration: z.string().trim().max(100).optional().default(''),
  trainingStartDate: z.string().date().optional(),
  trainingEndDate: z.string().date().optional(),
  issueDate: z.string().date(),
  studentEmail: z.string().trim().email().toLowerCase().optional().or(z.literal('')),
  contactNumber: z.string().trim().max(30).optional().default(''),
  institutionName: z.string().trim().max(160).optional().default(''),
  remarks: z.string().trim().max(500).optional().default(''),
  gradeOrScore: z.string().trim().max(60).optional().default(''),
  themeConfig: certificateThemeSchema.optional(),
  templateConfig: z.record(z.string(), z.unknown()).optional(),
  studentCustomId: z.string().trim().max(60).optional().default(''),
  eventData: certificateEventDataSchema,
}).superRefine((value, context) => {
  if (value.trainingStartDate && value.trainingEndDate && new Date(`${value.trainingEndDate}T00:00:00.000Z`) < new Date(`${value.trainingStartDate}T00:00:00.000Z`)) {
    context.addIssue({ code: 'custom', path: ['trainingEndDate'], message: 'Training end date cannot be earlier than start date.' });
  }
  addCertificateIssueRefinements(value, context);
});

export const issueManualStudentCertificateSchema = manualStudentCertificateSchema;
export const updateCertificateSettingsSchema = z.object({ manualStudentCertificateEnabled: z.boolean() }).strict();
export const updateCertificateTemplateSchema = z.object({
  templateConfig: z.record(z.string(), z.unknown()),
  certificateType: certificateTypeSchema.default('TRAINING_COMPLETION'),
}).strict().superRefine((value, context) => {
  for (const message of validateCertificateTemplate(value.templateConfig, value.certificateType)) {
    context.addIssue({ code: 'custom', path: ['templateConfig'], message });
  }
});
