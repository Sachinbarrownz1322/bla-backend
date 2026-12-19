import { z } from 'zod';
import { CERTIFICATE_TYPES, isTrainingCertificateType, normalizeCertificateType, validateCertificateTemplate } from '../utils/certificateTemplates.js';

export const certificateEventDataSchema = z.object({
  eventName: z.string().trim().max(160).optional().default(''),
  assessmentName: z.string().trim().max(160).optional().default(''),
  workshopName: z.string().trim().max(160).optional().default(''),
  seminarName: z.string().trim().max(160).optional().default(''),
  eventType: z.string().trim().max(80).optional().default(''),
  eventDate: z.string().date().optional().or(z.literal('')),
  eventVenue: z.string().trim().max(160).optional().default(''),
  eventTopic: z.string().trim().max(200).optional().default(''),
  trainerName: z.string().trim().max(120).optional().default(''),
  speakerName: z.string().trim().max(120).optional().default(''),
  eventDuration: z.string().trim().max(100).optional().default(''),
  achievement: z.string().trim().max(200).optional().default(''),
  score: z.string().trim().max(50).optional().default(''),
  grade: z.string().trim().max(30).optional().default(''),
  rank: z.string().trim().max(30).optional().default(''),
}).default({});

export function addCertificateIssueRefinements(value, context) {
  const type = normalizeCertificateType(value.certificateType);
  const event = value.eventData || {};
  if (isTrainingCertificateType(type)) {
    if (!value.courseId && !value.courseTitle?.trim()) context.addIssue({ code: 'custom', path: ['courseTitle'], message: type === 'INTERNSHIP' ? 'Internship title or domain is required.' : 'Course name is required for a training completion certificate.' });
    if (!value.duration?.trim()) context.addIssue({ code: 'custom', path: ['duration'], message: 'Duration is required.' });
    if (!value.trainingStartDate) context.addIssue({ code: 'custom', path: ['trainingStartDate'], message: 'Start date is required.' });
    if (!value.trainingEndDate) context.addIssue({ code: 'custom', path: ['trainingEndDate'], message: 'End date is required.' });
    if (value.trainingStartDate && value.trainingEndDate) {
      const start = new Date(value.trainingStartDate);
      const end = new Date(value.trainingEndDate);
      if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end < start) {
        context.addIssue({ code: 'custom', path: ['trainingEndDate'], message: 'Training End Date cannot be earlier than Training Start Date.' });
      }
    }
  }
  if (type === 'ASSESSMENT_PARTICIPATION' || type === 'ACHIEVEMENT' || type === 'MERIT') {
    if (!(event.assessmentName || event.eventName || value.courseTitle)?.trim()) context.addIssue({ code: 'custom', path: ['eventData', 'assessmentName'], message: 'Assessment or achievement context is required.' });
    if (!event.eventDate) context.addIssue({ code: 'custom', path: ['eventData', 'eventDate'], message: 'Event date is required.' });
  }
  if ((type === 'ACHIEVEMENT' || type === 'MERIT') && ![value.gradeOrScore, event.achievement, event.score, event.grade, event.rank].some((item) => String(item || '').trim())) {
    context.addIssue({ code: 'custom', path: ['eventData', 'achievement'], message: 'Enter a recorded score, grade, rank, or achievement.' });
  }
  if (type === 'ACHIEVEMENT' || type === 'MERIT') {
    const scoreOrGrade = [value.gradeOrScore, event.score, event.grade].find((item) => String(item || '').trim());
    if (scoreOrGrade && String(scoreOrGrade).trim().length > 60) {
      context.addIssue({ code: 'custom', path: ['gradeOrScore'], message: 'Score or grade is too long.' });
    }
  }
  if (type === 'WORKSHOP_PARTICIPATION' || type === 'WORKSHOP') {
    if (!(event.workshopName || event.eventName)?.trim()) context.addIssue({ code: 'custom', path: ['eventData', 'workshopName'], message: 'Workshop name is required.' });
    if (!event.eventDate) context.addIssue({ code: 'custom', path: ['eventData', 'eventDate'], message: 'Workshop event date is required.' });
  }
  if (type === 'INDUSTRIAL_VISIT') {
    if (!(event.eventTopic || event.eventName || value.courseTitle)?.trim()) context.addIssue({ code: 'custom', path: ['eventData', 'eventTopic'], message: 'Industrial visit title is required.' });
    if (!event.eventDate) context.addIssue({ code: 'custom', path: ['eventData', 'eventDate'], message: 'Visit date is required.' });
  }
  if (type === 'SEMINAR_PARTICIPATION') {
    if (!(event.seminarName || event.eventName)?.trim()) context.addIssue({ code: 'custom', path: ['eventData', 'seminarName'], message: 'Seminar name is required.' });
    if (!event.eventDate) context.addIssue({ code: 'custom', path: ['eventData', 'eventDate'], message: 'Seminar event date is required.' });
  }
  if (value.templateConfig) {
    for (const message of validateCertificateTemplate(value.templateConfig, type)) {
      context.addIssue({ code: 'custom', path: ['templateConfig'], message });
    }
  }
}

export const certificateTypeSchema = z.enum(CERTIFICATE_TYPES);

const themeColor = z.string().trim().regex(/^#[0-9a-f]{6}$/i, 'Choose a six-digit hexadecimal color.').optional();
export const certificateThemeSchema = z.object({
  primary: themeColor, secondary: themeColor, accent: themeColor, background: themeColor,
});
