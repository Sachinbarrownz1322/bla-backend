import { Counter } from '../models/Counter.js';
import { EnrollmentFee } from '../models/EnrollmentFee.js';
import { User } from '../models/User.js';
import { Course } from '../models/Course.js';

const DEFAULT_REGISTRATION_FEE = Number(process.env.ONE_TIME_REGISTRATION_FEE || 500);

export async function generateEnrollmentCode(targetYear = new Date().getFullYear()) {
  const key = `enrollment_${targetYear}`;
  const counter = await Counter.findOneAndUpdate(
    { key },
    { $inc: { seq: 1 } },
    { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }
  );
  return `ENR-${targetYear}-${String(counter.seq).padStart(5, '0')}`;
}

export async function createEnrollmentFeeSnapshot({ studentId, courseId, batchId = null, session = null }) {
  const existingQuery = EnrollmentFee.findOne({ student: studentId, course: courseId, status: 'ACTIVE' });
  if (session) existingQuery.session(session);
  const existing = await existingQuery.lean();
  if (existing) {
    return { snapshot: existing, created: false };
  }

  const [student, course] = await Promise.all([
    User.findById(studentId).select('otrProfile registrationFeePaid registrationFeeAmount').session(session || null).lean(),
    Course.findById(courseId).select('fee').session(session || null).lean(),
  ]);

  if (!student) {
    const err = new Error('Student not found');
    err.statusCode = 404;
    throw err;
  }
  if (!course) {
    const err = new Error('Course not found');
    err.statusCode = 404;
    throw err;
  }

  const baseCourseFee = Number(course.fee?.amount || 0);
  const hasActivePromo =
    Number(course.fee?.discountPercent || 0) > 0 &&
    (!course.fee?.discountDueDate || new Date(course.fee.discountDueDate) >= new Date());
  const promoDiscountPercent = hasActivePromo ? Number(course.fee.discountPercent) : 0;
  const netCourseFee = hasActivePromo
    ? Math.max(0, Math.round(baseCourseFee * (1 - promoDiscountPercent / 100)))
    : baseCourseFee;
  const promoDiscountAmount = Math.max(0, baseCourseFee - netCourseFee);

  const alreadyPaid = Boolean(student.registrationFeePaid);
  const previouslyPaidRegistrationFee = alreadyPaid
    ? Number(student.registrationFeeAmount || DEFAULT_REGISTRATION_FEE)
    : 0;
  const registrationFee = alreadyPaid ? 0 : DEFAULT_REGISTRATION_FEE;
  const originalTotalPayable = netCourseFee + registrationFee;

  const enrollmentCode = await generateEnrollmentCode();

  try {
    const [created] = await EnrollmentFee.create(
      [
        {
          enrollmentCode,
          student: student._id,
          otrProfile: student.otrProfile || null,
          course: course._id,
          batch: batchId || null,
          baseCourseFee,
          promoDiscountPercent,
          promoDiscountAmount,
          netCourseFee,
          registrationFee,
          previouslyPaidRegistrationFee,
          originalTotalPayable,
          currency: course.fee?.currency || 'INR',
          snapshotAt: new Date(),
          status: 'ACTIVE',
          pricingSource: 'ENROLLMENT_SNAPSHOT',
        },
      ],
      session ? { session } : undefined
    );
    return { snapshot: created.toObject(), created: true };
  } catch (err) {
    if (err?.code === 11000) {
      const concurrent = await EnrollmentFee.findOne({ student: studentId, course: courseId, status: 'ACTIVE' })
        .session(session || null)
        .lean();
      if (concurrent) return { snapshot: concurrent, created: false };
    }
    throw err;
  }
}
