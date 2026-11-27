import { z } from 'zod';

const indianPhoneRegex = /^(?:\+91|91|0)?[6-9]\d{9}$/;

export function normalizeIndianPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.slice(-10);
}

export const sendEmailOtpSchema = z.object({
  email: z.string().trim().email('Valid email address is required').toLowerCase(),
});

export const verifyEmailOtpSchema = z.object({
  email: z.string().trim().email('Valid email address is required').toLowerCase(),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
});

export const sendMobileOtpSchema = z.object({
  phone: z.string().trim().regex(indianPhoneRegex, 'Valid 10-digit Indian phone number is required'),
});

export const verifyMobileOtpSchema = z.object({
  phone: z.string().trim().regex(indianPhoneRegex, 'Valid 10-digit Indian phone number is required'),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
});

export const resendConfirmationSchema = z.object({
  email: z.string().trim().email('Valid email address is required').toLowerCase(),
  otrNumber: z.string().trim().min(5, 'Valid OTR number is required').toUpperCase(),
});

export const registerOTRSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  fatherName: z.string().trim().min(2, "Father's name is required").max(120),
  motherName: z.string().trim().max(120).optional().default(''),
  dob: z.string().refine((val) => !Number.isNaN(Date.parse(val)), 'Valid date of birth is required'),
  gender: z.enum(['Male', 'Female', 'Other']),
  category: z.enum(['GEN', 'OBC', 'SC', 'ST', 'EWS']).optional().default('GEN'),
  email: z.string().trim().email('Valid email address is required').toLowerCase(),
  phone: z.string().trim().regex(indianPhoneRegex, 'Valid 10-digit Indian phone number is required'),
  alternatePhone: z
    .string()
    .trim()
    .refine((v) => !v || indianPhoneRegex.test(v), 'Valid 10-digit alternate phone number is required')
    .optional()
    .default(''),
  address: z.object({
    street: z.string().trim().optional().default(''),
    city: z.string().trim().min(2, 'City is required'),
    district: z.string().trim().min(2, 'District is required'),
    state: z.string().trim().min(2, 'State is required'),
    pincode: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Valid 6-digit Indian PIN code is required'),
  }),
  education: z.object({
    highestQualification: z.string().trim().min(1, 'Qualification is required'),
    stream: z.string().trim().optional().default(''),
    collegeUniversity: z.string().trim().min(2, 'College / University is required'),
    passingYear: z.coerce.number().int().min(1980).max(2035),
    percentageOrCgpa: z.string().trim().optional().default(''),
  }),
  trainingTrack: z.string().trim().min(2, 'Training track is required'),
  preferredBatchMode: z
    .enum(['Classroom (Lucknow)', 'Hybrid', 'Online Live'])
    .optional()
    .default('Classroom (Lucknow)'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});
