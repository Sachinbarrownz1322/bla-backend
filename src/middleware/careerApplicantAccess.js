function normalizedScope() {
  return String(process.env.CAREER_HR_APPLICANT_SCOPE || 'NONE').trim().toUpperCase();
}

export function getCareerApplicantHrPolicy(req) {
  const roleName = String(req.user?.roleName || '').toUpperCase();
  if (roleName === 'SUPER_ADMIN' || roleName === 'ADMIN') {
    return { allowed: true, scope: 'ALL', jobIds: [] };
  }
  if (roleName !== 'HR') {
    return { allowed: false, scope: 'DENIED', jobIds: [], reason: 'Applicant records are restricted to authorized staff.' };
  }

  const scope = normalizedScope();
  if (scope === 'ALL') {
    return { allowed: true, scope: 'ALL', jobIds: [] };
  }
  if (scope === 'ASSIGNED_JOBS') {
    const configuredIds = String(process.env.CAREER_HR_ASSIGNED_JOB_IDS || '').split(',').map((value) => value.trim());
    if (configuredIds.length === 0 || configuredIds.some((id) => !id || !/^[a-f\d]{24}$/i.test(id))) {
      return {
        allowed: false,
        scope: 'NONE',
        jobIds: [],
        reason: 'HR applicant job assignment configuration is invalid or missing.',
      };
    }
    const jobIds = [...new Set(configuredIds.map((id) => id.toLowerCase()))];
    return { allowed: true, scope: 'ASSIGNED_JOBS', jobIds };
  }
  return {
    allowed: false,
    scope: 'NONE',
    jobIds: [],
    reason: 'HR applicant access is not configured. Client policy approval is required.',
  };
}
