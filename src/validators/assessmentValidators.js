import { z } from 'zod';

const objectIdSchema = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, 'Invalid ObjectId');

const certificateConfigSchema = z
  .object({
    enabled: z.boolean().optional().default(false),
    template: z.string().trim().max(120).optional().default('BLA_PARTICIPATION_DEFAULT'),
    certificateType: z
      .enum(['ASSESSMENT_PARTICIPATION', 'ACHIEVEMENT', 'MERIT'])
      .optional()
      .default('ASSESSMENT_PARTICIPATION'),
    title: z.string().trim().max(200).optional().default('Certificate of Participation'),
    statement: z.string().trim().max(1000).optional(),
    issuingOrganization: z.string().trim().max(160).optional().default('Barrownz Learning Academy'),
    authorizedSignatory: z.string().trim().max(160).optional().default('Director, Barrownz Learning Academy'),
  })
  .optional();

export const createAssessmentSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(150),
  code: z
    .string()
    .trim()
    .min(3, 'Code must be at least 3 characters')
    .max(40)
    .toUpperCase(),
  courseId: z.string().trim().optional(),
  courseName: z.string().trim().max(120).optional().default(''),
  batchId: z.string().trim().nullable().optional(),
  batchName: z.string().trim().max(120).optional().default(''),
  description: z.string().trim().max(1000).optional().default(''),
  durationMinutes: z.coerce.number().int().min(1).max(360).default(60),
  totalMarks: z.coerce.number().min(1).max(1000).default(100),
  passingPercentage: z.coerce.number().min(0).max(100).default(60),
  negativeMarking: z
    .object({
      isAllowed: z.boolean().default(false),
      penalty: z.coerce.number().min(0).max(50).default(0),
    })
    .optional()
    .default({ isAllowed: false, penalty: 0 }),
  instructions: z.array(z.string().trim().min(1)).optional().default([]),
  startTime: z.string().datetime().nullable().optional(),
  endTime: z.string().datetime().nullable().optional(),
  status: z.enum(['DRAFT', 'SCHEDULED', 'LIVE', 'COMPLETED', 'ARCHIVED']).optional().default('DRAFT'),
  certificateConfig: certificateConfigSchema,
});

export const updateAssessmentSchema = z.object({
  title: z.string().trim().min(3).max(150).optional(),
  description: z.string().trim().max(1000).optional(),
  batchId: objectIdSchema.nullable().optional(),
  durationMinutes: z.coerce.number().int().min(1).max(360).optional(),
  totalMarks: z.coerce.number().min(1).max(1000).optional(),
  passingPercentage: z.coerce.number().min(0).max(100).optional(),
  negativeMarking: z
    .object({
      isAllowed: z.boolean(),
      penalty: z.coerce.number().min(0).max(50),
    })
    .optional(),
  instructions: z.array(z.string().trim().min(1)).optional(),
  startTime: z.string().datetime().nullable().optional(),
  endTime: z.string().datetime().nullable().optional(),
  status: z.enum(['DRAFT', 'SCHEDULED', 'LIVE', 'COMPLETED', 'ARCHIVED']).optional(),
  certificateConfig: certificateConfigSchema,
});

const questionItemSchema = z.object({
  questionText: z.string().trim().min(3, 'Question text is required').max(2000),
  codeSnippet: z.string().max(4000).optional().default(''),
  options: z
    .array(
      z.object({
        optionKey: z.enum(['A', 'B', 'C', 'D']),
        optionText: z.string().trim().min(1, 'Option text is required').max(500),
      })
    )
    .min(2, 'At least 2 options are required')
    .max(4, 'Maximum 4 options allowed'),
  correctOption: z.enum(['A', 'B', 'C', 'D']),
  marks: z.coerce.number().min(0.5).max(100).default(2),
  explanation: z.string().trim().max(1000).optional().default(''),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional().default('MEDIUM'),
  order: z.coerce.number().int().min(0).optional().default(0),
});

export const addQuestionsSchema = z.object({
  questions: z.array(questionItemSchema).min(1, 'At least one question is required').max(100),
});

export const updateQuestionSchema = z.object({
  questionText: z.string().trim().min(3).max(2000).optional(),
  codeSnippet: z.string().max(4000).optional(),
  options: z.array(z.object({
    optionKey: z.enum(['A', 'B', 'C', 'D']),
    optionText: z.string().trim().min(1).max(500),
  })).min(2).max(4).optional(),
  correctOption: z.enum(['A', 'B', 'C', 'D']).optional(),
  marks: z.coerce.number().min(0.5).max(100).optional(),
  explanation: z.string().trim().max(1000).optional(),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
  order: z.coerce.number().int().min(0).optional(),
}).refine((value) => Object.keys(value).length > 0, 'At least one field is required');

export const saveAnswerSchema = z.object({
  questionId: objectIdSchema,
  selectedOption: z.enum(['A', 'B', 'C', 'D']).nullable(),
  timeSpentSeconds: z.coerce.number().int().min(0).max(86400).optional().default(0),
});

export const proctorFlagSchema = z.object({
  type: z.enum(['TAB_SWITCH', 'FULLSCREEN_EXIT']),
});

export const submitAssessmentSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: objectIdSchema,
        selectedOption: z.enum(['A', 'B', 'C', 'D']).nullable(),
        timeSpentSeconds: z.coerce.number().int().min(0).max(86400).optional().default(0),
      })
    )
    .optional(),
  autoSubmitted: z.boolean().optional().default(false),
});

export const availabilitySchema = z.object({
  isEnabled: z.boolean(),
});
