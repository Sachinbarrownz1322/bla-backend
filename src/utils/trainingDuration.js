export function calendarDaysInclusive(startDate, endDate) {
  const start = Date.parse(`${startDate}T00:00:00.000Z`);
  const end = Date.parse(`${endDate}T00:00:00.000Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.floor((end - start) / 86_400_000) + 1;
}

export function parseTrainingDurationDays(duration) {
  const match = String(duration || '').trim().match(/^(\d+)\s*(day|days|week|weeks)$/i);
  if (!match) return null;
  const count = Number(match[1]);
  if (!Number.isSafeInteger(count) || count < 1) return null;
  return /week/i.test(match[2]) ? count * 7 : count;
}

export function validateTrainingDuration(startDate, endDate, duration) {
  const actualDays = calendarDaysInclusive(startDate, endDate);
  if (actualDays === null) return { valid: false, message: 'Training end date must be on or after the start date.' };
  const enteredDays = parseTrainingDurationDays(duration);
  if (enteredDays === null) return { valid: false, message: 'Enter training duration as a whole number of days or weeks (for example, 45 days or 6 weeks).' };
  if (enteredDays !== actualDays) {
    return { valid: false, actualDays, enteredDays, message: `The selected period is ${actualDays} calendar days inclusive, but the entered duration is ${enteredDays} days. Correct the duration or training dates before issuing.` };
  }
  return { valid: true, actualDays, enteredDays, message: '' };
}
