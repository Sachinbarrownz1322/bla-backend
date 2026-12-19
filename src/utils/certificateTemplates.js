export const CERTIFICATE_TYPE_DEFINITIONS = [
  { value: 'TRAINING_COMPLETION', label: 'Training Completion' },
  { value: 'ASSESSMENT_PARTICIPATION', label: 'Assessment / Quiz Participation' },
  { value: 'ACHIEVEMENT', label: 'Achievement' },
  { value: 'WORKSHOP_PARTICIPATION', label: 'Workshop Participation' },
  { value: 'SEMINAR_PARTICIPATION', label: 'Seminar Participation' },
];

export const CERTIFICATE_TYPES = [
  ...CERTIFICATE_TYPE_DEFINITIONS.map(({ value }) => value),
  'INTERNSHIP', 'WORKSHOP', 'INDUSTRIAL_VISIT', 'MERIT',
];

export const CERTIFICATE_TYPE_LABELS = Object.fromEntries([
  ...CERTIFICATE_TYPE_DEFINITIONS.map(({ value, label }) => [value, label]),
  ['INTERNSHIP', 'Internship'], ['WORKSHOP', 'Workshop'],
  ['INDUSTRIAL_VISIT', 'Industrial Visit'], ['MERIT', 'Merit'],
]);

const COMMON_PLACEHOLDERS = ['studentName', 'issueDate', 'certificateId', 'qrCode', 'organizationName'];
export const CERTIFICATE_TYPE_PLACEHOLDERS = {
  TRAINING_COMPLETION: [...COMMON_PLACEHOLDERS, 'courseName', 'trainingDuration', 'startDate', 'endDate'],
  ASSESSMENT_PARTICIPATION: [...COMMON_PLACEHOLDERS, 'assessmentName', 'eventType', 'eventDate'],
  ACHIEVEMENT: [...COMMON_PLACEHOLDERS, 'assessmentName', 'courseName', 'eventDate', 'score', 'grade', 'rank', 'achievement'],
  WORKSHOP_PARTICIPATION: [...COMMON_PLACEHOLDERS, 'workshopName', 'eventDate', 'eventVenue', 'eventTopic', 'trainerName', 'eventDuration'],
  SEMINAR_PARTICIPATION: [...COMMON_PLACEHOLDERS, 'seminarName', 'eventDate', 'eventVenue', 'eventTopic', 'speakerName', 'eventDuration'],
  INTERNSHIP: [...COMMON_PLACEHOLDERS, 'courseName', 'trainingDuration', 'startDate', 'endDate'],
  WORKSHOP: [...COMMON_PLACEHOLDERS, 'workshopName', 'eventDate', 'eventVenue', 'eventTopic', 'trainerName', 'eventDuration'],
  INDUSTRIAL_VISIT: [...COMMON_PLACEHOLDERS, 'eventTopic', 'eventDate', 'eventVenue', 'eventDuration'],
  MERIT: [...COMMON_PLACEHOLDERS, 'assessmentName', 'courseName', 'eventDate', 'score', 'grade', 'rank', 'achievement'],
};

const academy = 'Barrownz Learning Academy';
export const DEFAULT_CERTIFICATE_TEMPLATES = {
  TRAINING_COMPLETION: {
    heading: 'CERTIFICATE OF COMPLETION', subtitle: '', organizationName: academy,
    introductoryStatement: 'This certificate is proudly presented to',
    mainWording: 'for successfully completing the {{courseName}} training program conducted by {{organizationName}}. The training program was completed over a duration of {{trainingDuration}}, from {{startDate}} to {{endDate}}.',
    closingMessage: 'We appreciate your dedication and wish you success in your future endeavors.',
    footerText: '', signatureDesignation: 'Authorized Signatory', websiteText: 'www.barrownzlearning.com',
    optionalFieldLabels: {}, optionalTextBlocks: [],
  },
  ASSESSMENT_PARTICIPATION: {
    heading: 'CERTIFICATE OF PARTICIPATION', subtitle: '', organizationName: academy,
    introductoryStatement: 'This certificate is proudly presented to',
    mainWording: 'for participating in {{assessmentName}}, organized by {{organizationName}} on {{eventDate}}.',
    closingMessage: 'Your enthusiasm and participation are appreciated.',
    footerText: '', signatureDesignation: 'Authorized Signatory', websiteText: 'www.barrownzlearning.com',
    optionalFieldLabels: {}, optionalTextBlocks: [],
  },
  ACHIEVEMENT: {
    heading: 'CERTIFICATE OF ACHIEVEMENT', subtitle: '', organizationName: academy,
    introductoryStatement: 'This certificate is proudly presented to',
    mainWording: 'in recognition of the verified achievement in {{assessmentName}} on {{eventDate}}.',
    closingMessage: 'Congratulations on this achievement.',
    footerText: '', signatureDesignation: 'Authorized Signatory', websiteText: 'www.barrownzlearning.com',
    optionalFieldLabels: { score: 'Score', grade: 'Grade', rank: 'Rank', achievement: 'Achievement' }, optionalTextBlocks: [],
  },
  WORKSHOP_PARTICIPATION: {
    heading: 'CERTIFICATE OF PARTICIPATION', subtitle: '', organizationName: academy,
    introductoryStatement: 'This certificate is proudly presented to',
    mainWording: 'for actively participating in the workshop {{workshopName}}, organized by {{organizationName}} on {{eventDate}}.',
    closingMessage: 'Thank you for your participation and enthusiasm.',
    footerText: '', signatureDesignation: 'Authorized Signatory', websiteText: 'www.barrownzlearning.com',
    optionalFieldLabels: { eventTopic: 'Workshop Topic', trainerName: 'Trainer / Speaker', eventVenue: 'Venue', eventDuration: 'Event Duration' }, optionalTextBlocks: [],
  },
  SEMINAR_PARTICIPATION: {
    heading: 'CERTIFICATE OF PARTICIPATION', subtitle: '', organizationName: academy,
    introductoryStatement: 'This certificate is proudly presented to',
    mainWording: 'for participating in the seminar {{seminarName}}, organized by {{organizationName}} on {{eventDate}}.',
    closingMessage: 'We appreciate your interest and active participation.',
    footerText: '', signatureDesignation: 'Authorized Signatory', websiteText: 'www.barrownzlearning.com',
    optionalFieldLabels: { eventTopic: 'Seminar Topic', speakerName: 'Speaker', eventVenue: 'Venue', eventDuration: 'Event Duration' }, optionalTextBlocks: [],
  },
  INTERNSHIP: {
    heading: 'CERTIFICATE OF INTERNSHIP', subtitle: '', organizationName: academy,
    introductoryStatement: 'This certificate is proudly presented to',
    mainWording: 'for successfully completing the internship in {{courseName}} with a duration of {{trainingDuration}}, conducted by {{organizationName}} from {{startDate}} to {{endDate}}.',
    closingMessage: 'We commend your dedication, professionalism, and performance during the internship.',
    footerText: '', signatureDesignation: 'Authorized Signatory', websiteText: 'www.barrownzlearning.com',
    optionalFieldLabels: {}, optionalTextBlocks: [],
  },
  WORKSHOP: {
    heading: 'CERTIFICATE OF PARTICIPATION', subtitle: '', organizationName: academy,
    introductoryStatement: 'This certificate is proudly presented to',
    mainWording: 'for actively participating in the workshop {{workshopName}}, organized by {{organizationName}} on {{eventDate}}.',
    closingMessage: 'Thank you for your participation and enthusiasm.',
    footerText: '', signatureDesignation: 'Authorized Signatory', websiteText: 'www.barrownzlearning.com',
    optionalFieldLabels: { eventTopic: 'Workshop Topic', trainerName: 'Trainer / Speaker', eventVenue: 'Venue', eventDuration: 'Event Duration' }, optionalTextBlocks: [],
  },
  INDUSTRIAL_VISIT: {
    heading: 'CERTIFICATE OF PARTICIPATION', subtitle: '', organizationName: academy,
    introductoryStatement: 'This certificate is proudly presented to',
    mainWording: 'for participating in the industrial visit {{eventTopic}}, organized by {{organizationName}} on {{eventDate}}.',
    closingMessage: 'We appreciate your active engagement and curiosity.',
    footerText: '', signatureDesignation: 'Authorized Signatory', websiteText: 'www.barrownzlearning.com',
    optionalFieldLabels: { eventVenue: 'Organization / Site', eventDuration: 'Duration' }, optionalTextBlocks: [],
  },
  MERIT: {
    heading: 'CERTIFICATE OF MERIT', subtitle: '', organizationName: academy,
    introductoryStatement: 'This certificate is proudly presented to',
    mainWording: 'in recognition of outstanding merit and performance in {{assessmentName}} on {{eventDate}}.',
    closingMessage: 'Congratulations on this distinguished accomplishment.',
    footerText: '', signatureDesignation: 'Authorized Signatory', websiteText: 'www.barrownzlearning.com',
    optionalFieldLabels: { score: 'Score', grade: 'Grade', rank: 'Rank', achievement: 'Achievement' }, optionalTextBlocks: [],
  },
};

export function isTrainingCertificateType(value) {
  return ['TRAINING_COMPLETION', 'INTERNSHIP'].includes(normalizeCertificateType(value));
}

export function normalizeCertificateType(value) {
  const type = String(value || 'TRAINING_COMPLETION').trim().toUpperCase();
  if (['PARTICIPATION', 'ASSESSMENT', 'QUIZ'].includes(type)) return 'ASSESSMENT_PARTICIPATION';
  return CERTIFICATE_TYPES.includes(type) ? type : 'TRAINING_COMPLETION';
}

export function isSupportedCertificateType(value) {
  const type = String(value || '').trim().toUpperCase();
  return CERTIFICATE_TYPES.includes(type);
}

export function getCertificateTemplate(settings, certificateType) {
  const type = normalizeCertificateType(certificateType);
  return settings?.templateConfigs?.[type]
    || (type === 'TRAINING_COMPLETION' ? settings?.templateConfig : null)
    || DEFAULT_CERTIFICATE_TEMPLATES[type]
    || DEFAULT_CERTIFICATE_TEMPLATES.TRAINING_COMPLETION;
}

export function getCertificateTemplateVersion(settings, certificateType) {
  const type = normalizeCertificateType(certificateType);
  return settings?.templateVersions?.[type] || (type === 'TRAINING_COMPLETION' ? settings?.templateVersion : null) || 1;
}

export function normalizeCertificateEvent(eventData, certificateType, title, gradeOrScore) {
  if (isTrainingCertificateType(certificateType)) return {};
  const event = { ...(eventData || {}) };
  if (['ASSESSMENT_PARTICIPATION', 'ACHIEVEMENT', 'MERIT'].includes(certificateType)) {
    event.assessmentName = event.assessmentName || event.eventName || title || '';
  }
  if (['WORKSHOP_PARTICIPATION', 'WORKSHOP'].includes(certificateType)) {
    event.workshopName = event.workshopName || event.eventName || '';
  }
  if (certificateType === 'INDUSTRIAL_VISIT') event.eventTopic = event.eventTopic || event.eventName || title || '';
  if (certificateType === 'SEMINAR_PARTICIPATION') event.seminarName = event.seminarName || event.eventName || '';
  if (['MERIT', 'ACHIEVEMENT'].includes(certificateType) && gradeOrScore && !event.grade && !event.score) {
    event.grade = gradeOrScore;
  }
  return event;
}

export function validateCertificateTemplate(templateConfig, certificateType) {
  const rawType = String(certificateType || '').trim().toUpperCase();
  if (!isSupportedCertificateType(rawType)) {
    return [`Unknown certificate type: ${rawType || '(missing)'}.`];
  }
  const type = normalizeCertificateType(rawType);
  const allowed = new Set(CERTIFICATE_TYPE_PLACEHOLDERS[type] || COMMON_PLACEHOLDERS);
  const errors = [];
  const textLimits = {
    heading: 120, title: 120, subtitle: 100, organizationName: 160, institutionName: 160,
    introductoryStatement: 220, mainWording: 750, completionStatement: 750, statement: 750,
    closingMessage: 320, footerText: 320, signatureDesignation: 120, signatoryName: 120,
    websiteText: 120, websiteUrl: 120, studentCollege: 160, studentStream: 100, slogan: 120,
  };
  for (const [key, max] of Object.entries(textLimits)) {
    const value = templateConfig?.[key];
    if (value !== undefined && (typeof value !== 'string' || value.length > max)) {
      errors.push(`${key} must be plain text with up to ${max} characters.`);
    }
  }
  const blocks = templateConfig?.optionalTextBlocks;
  if (blocks !== undefined && (!Array.isArray(blocks) || blocks.length > 4
    || blocks.some((text) => typeof text !== 'string' || text.length > 250))) {
    errors.push('Optional text blocks support up to four lines of 250 characters each.');
  }
  const visit = (value, path = 'templateConfig') => {
    if (typeof value === 'string') {
      if (/<\/?[a-z][^>]*>|javascript\s*:/i.test(value)) errors.push(`${path} must contain plain text, not HTML or JavaScript.`);
      for (const [, token] of value.matchAll(/{{\s*([A-Za-z][A-Za-z0-9]*)\s*}}/g)) {
        if (!allowed.has(token)) errors.push(`${path} uses unsupported placeholder {{${token}}} for ${type}.`);
      }
      for (const match of value.matchAll(/{{[^}]*}}/g)) {
        if (!/^{{\s*[A-Za-z][A-Za-z0-9]*\s*}}$/.test(match[0])) errors.push(`${path} contains an invalid placeholder.`);
      }
      return;
    }
    if (Array.isArray(value)) return value.forEach((child, index) => visit(child, `${path}[${index}]`));
    if (value && typeof value === 'object') Object.entries(value).forEach(([key, child]) => visit(child, `${path}.${key}`));
  };
  visit(templateConfig);
  return [...new Set(errors)];
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().replace(/\s+([,.;:])/g, '$1');
}

export function resolveCertificateTemplate(templateConfig, values = {}, certificateType) {
  const type = normalizeCertificateType(certificateType);
  const fallbackTemplate = DEFAULT_CERTIFICATE_TEMPLATES[type] || DEFAULT_CERTIFICATE_TEMPLATES.TRAINING_COMPLETION;
  const overrides = templateConfig || {};
  const input = {
    ...fallbackTemplate,
    ...overrides,
    heading: overrides.heading || overrides.title || fallbackTemplate.heading,
    organizationName: overrides.organizationName || overrides.institutionName || fallbackTemplate.organizationName,
    signatureDesignation: overrides.signatureDesignation || overrides.signatoryName || fallbackTemplate.signatureDesignation,
    websiteText: overrides.websiteText || overrides.websiteUrl || fallbackTemplate.websiteText,
    mainWording: overrides.mainWording || overrides.completionStatement || overrides.statement || fallbackTemplate.mainWording,
  };
  const tokens = {
    studentName: values.studentName, courseName: values.courseName, trainingDuration: values.trainingDuration,
    startDate: values.startDate, endDate: values.endDate, assessmentName: values.assessmentName,
    workshopName: values.workshopName, seminarName: values.seminarName, eventType: values.eventType,
    eventDate: values.eventDate, eventVenue: values.eventVenue, eventTopic: values.eventTopic,
    trainerName: values.trainerName, speakerName: values.speakerName, eventDuration: values.eventDuration,
    score: values.score, grade: values.grade, rank: values.rank, achievement: values.achievement,
    issueDate: values.issueDate, certificateId: values.certificateId, qrCode: values.qrCode,
    organizationName: values.organizationName || input.organizationName || academy,
  };
  const resolve = (value, key = '') => {
    if (typeof value === 'string') {
      if (key === 'optionalTextBlocks' && /{{\s*[A-Za-z][A-Za-z0-9]*\s*}}/.test(value)) {
        const names = [...value.matchAll(/{{\s*([A-Za-z][A-Za-z0-9]*)\s*}}/g)].map((match) => match[1]);
        if (names.some((name) => !String(tokens[name] || '').trim())) return '';
      }
      return cleanText(value.replace(/{{\s*([A-Za-z][A-Za-z0-9]*)\s*}}/g, (_match, name) => tokens[name] ?? ''));
    }
    if (Array.isArray(value)) return value.map((child) => resolve(child, key)).filter((child) => child !== '');
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([childKey, child]) => [childKey, resolve(child, childKey)]));
    return value;
  };
  const resolved = resolve(input);
  resolved.title = resolved.heading || resolved.title || fallbackTemplate.heading;
  resolved.institutionName = resolved.organizationName || resolved.institutionName || academy;
  resolved.signatoryName = resolved.signatureDesignation || resolved.signatoryName || 'Authorized Signatory';
  resolved.websiteUrl = resolved.websiteText || resolved.websiteUrl || '';
  return resolved;
}

export function getCertificateTypeLabel(certificateType) {
  const type = normalizeCertificateType(certificateType);
  return CERTIFICATE_TYPE_LABELS[type] || type.replace(/_/g, ' ');
}
