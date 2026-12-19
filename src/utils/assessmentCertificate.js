import crypto from 'node:crypto';
import { Certificate } from '../models/Certificate.js';
import { CertificateSettings } from '../models/CertificateSettings.js';
import { certificateVerificationUrl, generateCertificateId } from './certificateGenerator.js';
import { getCertificateTemplate, getCertificateTemplateVersion, resolveCertificateTemplate } from './certificateTemplates.js';

const assessmentFields = {
  'Student Name': 'studentName',
  'Assessment Name': 'assessmentName',
  'Issue Date': 'issueDate',
  'Certificate Number': 'certificateId',
};
const defaultParticipationStatement = 'This is to certify that [Student Name] has participated in [Assessment Name] held on [Issue Date] (Certificate No: [Certificate Number]).';

export async function issueAssessmentCertificate(assessment, submission, student) {
  const config = assessment.certificateConfig;
  if (!config?.enabled || !submission || !student || !['SUBMITTED', 'AUTO_SUBMITTED'].includes(submission.status)) {
    return null;
  }
  const type = config.certificateType || 'ASSESSMENT_PARTICIPATION';
  const graded = type === 'ACHIEVEMENT' || type === 'MERIT';
  if (!['ASSESSMENT_PARTICIPATION', 'ACHIEVEMENT', 'MERIT'].includes(type)
    || !submission.attemptedCount || (graded && !submission.isPassed)) return null;

  // Treat revoked or archived awards as existing awards so a repeated submission cannot reissue them.
  const scope = { user: student.id, assessment: assessment._id, certificateType: type };
  const existing = await Certificate.findOne(scope).select('certificateId isRevoked isDeleted').lean();
  if (existing) return existing.isRevoked || existing.isDeleted ? null : existing.certificateId;

  const settings = await CertificateSettings.findOne({ key: 'global' }).lean();
  const templateVersion = getCertificateTemplateVersion(settings, type);
  const issueDate = new Date(submission.submittedAt || Date.now()).toISOString().slice(0, 10);
  const certificateId = await generateCertificateId(Number(issueDate.slice(0, 4)));
  const verificationUrl = certificateVerificationUrl(certificateId);
  const gradeOrScore = graded ? `${submission.percentage}%` : '';
  const eventData = { assessmentName: assessment.title, eventDate: issueDate, ...(graded ? { score: gradeOrScore } : {}) };
  const statementOverride = graded && config.statement === defaultParticipationStatement ? '' : config.statement;
  const headingOverride = graded && config.title?.toLowerCase() === 'certificate of participation' ? '' : config.title;
  const statement = statementOverride?.replace(/\[([^\]]+)]/g, (placeholder, field) => (
    Object.hasOwn(assessmentFields, field) ? `{{${assessmentFields[field]}}}` : placeholder
  ));
  const templateConfig = resolveCertificateTemplate({
    ...getCertificateTemplate(settings, type),
    ...(headingOverride ? { heading: headingOverride } : {}),
    ...(statement ? { mainWording: statement } : {}),
    ...(config.issuingOrganization ? { organizationName: config.issuingOrganization } : {}),
    ...(config.authorizedSignatory ? { signatureDesignation: config.authorizedSignatory } : {}),
  }, { studentName: student.name, issueDate, certificateId, qrCode: verificationUrl, ...eventData }, type);

  const issuanceFingerprint = crypto.createHash('sha256')
    .update(['AUTO_ASSESSMENT', student.id, assessment._id, type, submission._id].join('|'))
    .digest('hex');
  try {
    const certificate = await Certificate.create({
      ...scope,
      certificateId,
      sourceType: 'REGISTERED_STUDENT_CERTIFICATE',
      issuanceFingerprint,
      studentName: student.name,
      studentEmail: student.email,
      otrProfile: submission.otrProfile || null,
      course: assessment.course?._id || assessment.course || null,
      courseTitle: assessment.courseName || '',
      batch: assessment.batch?._id || assessment.batch || null,
      submission: submission._id,
      issueDate,
      eventData,
      gradeOrScore,
      templateVersion,
      templateConfig,
      verificationUrl,
      qrCodeData: verificationUrl,
      issuedContentSnapshot: {
        certificateId, studentName: student.name, certificateType: type, issueDate,
        eventData, gradeOrScore, templateConfig, templateVersion, verificationUrl,
        themePreset: assessment.certificateTheme,
      },
    });
    return certificate.certificateId;
  } catch (error) {
    if (error?.code !== 11000 || !error.keyPattern?.issuanceFingerprint) throw error;
    const issued = await Certificate.findOne(scope).select('certificateId isRevoked isDeleted').lean();
    return issued && !issued.isDeleted && !issued.isRevoked ? issued.certificateId : null;
  }
}
