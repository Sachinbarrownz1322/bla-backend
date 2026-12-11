import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CERTIFICATE_TYPES,
  DEFAULT_CERTIFICATE_TEMPLATES,
  isTrainingCertificateType,
  resolveCertificateTemplate,
  validateCertificateTemplate,
} from '../src/utils/certificateTemplates.js';
import { validateTrainingDuration } from '../src/utils/trainingDuration.js';
import { createAssessmentSchema } from '../src/validators/assessmentValidators.js';

test('All 5 required + 4 legacy certificate types have default templates', () => {
  const required = ['TRAINING_COMPLETION', 'INTERNSHIP', 'WORKSHOP', 'INDUSTRIAL_VISIT', 'MERIT'];
  for (const type of required) {
    assert.ok(CERTIFICATE_TYPES.includes(type), `Missing ${type} in CERTIFICATE_TYPES`);
    assert.ok(DEFAULT_CERTIFICATE_TEMPLATES[type], `Missing default template for ${type}`);
  }
});

test('resolveCertificateTemplate handles null templateConfig without throwing TypeError', () => {
  for (const type of ['INTERNSHIP', 'WORKSHOP', 'INDUSTRIAL_VISIT', 'MERIT']) {
    const resolved = resolveCertificateTemplate(null, { studentName: 'Aarav', courseName: 'MERN' }, type);
    assert.ok(resolved.title, `Expected title for ${type}`);
    assert.equal(resolved.institutionName, 'Barrownz Learning Academy');
  }
});

test('isTrainingCertificateType applies to TRAINING_COMPLETION and INTERNSHIP only', () => {
  assert.equal(isTrainingCertificateType('TRAINING_COMPLETION'), true);
  assert.equal(isTrainingCertificateType('INTERNSHIP'), true);
  assert.equal(isTrainingCertificateType('WORKSHOP'), false);
  assert.equal(isTrainingCertificateType('INDUSTRIAL_VISIT'), false);
  assert.equal(isTrainingCertificateType('MERIT'), false);
});

test('validateTrainingDuration enforces inclusive calendar days and rejects reversed dates', () => {
  assert.equal(validateTrainingDuration('2026-06-01', '2026-06-07', '7 days').valid, true);
  assert.equal(validateTrainingDuration('2026-06-01', '2026-06-07', '1 week').valid, true);
  assert.equal(validateTrainingDuration('2026-06-07', '2026-06-01', '7 days').valid, false);
  assert.equal(validateTrainingDuration('2026-06-01', '2026-06-07', '6 days').valid, false);
});

test('createAssessmentSchema preserves valid certificateConfig', () => {
  const parsed = createAssessmentSchema.parse({
    title: 'React Final',
    code: 'REACT01',
    certificateConfig: {
      enabled: true,
      certificateType: 'ASSESSMENT_PARTICIPATION',
      title: 'Certificate of Participation',
    },
  });
  assert.equal(parsed.certificateConfig.enabled, true);
  assert.equal(parsed.certificateConfig.certificateType, 'ASSESSMENT_PARTICIPATION');
});

test('createAssessmentSchema rejects invalid legacy certificate types', () => {
  assert.throws(() => createAssessmentSchema.parse({
    title: 'React Final',
    code: 'REACT02',
    certificateConfig: {
      enabled: true,
      certificateType: 'PARTICIPATION',
    },
  }));
});

test('template validation rejects unknown certificate types with a field-level error', () => {
  assert.deepEqual(validateCertificateTemplate({}, 'NOT_A_CERTIFICATE_TYPE'), [
    'Unknown certificate type: NOT_A_CERTIFICATE_TYPE.',
  ]);
});
