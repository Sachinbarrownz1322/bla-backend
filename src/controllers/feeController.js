import { FeeLedger } from '../models/FeeLedger.js';
import { User } from '../models/User.js';
import { Course } from '../models/Course.js';
import { logAudit } from '../utils/auditLogger.js';

const DEFAULT_REGISTRATION_FEE = Number(process.env.ONE_TIME_REGISTRATION_FEE || 500);

function computeCourseFee(course) {
  const baseFee = Number(course.fee?.amount || 0);
  const hasActiveDiscount =
    course.fee?.discountPercent > 0 &&
    (!course.fee?.discountDueDate || new Date(course.fee.discountDueDate) >= new Date());
  return hasActiveDiscount
    ? Math.max(0, Math.round(baseFee * (1 - course.fee.discountPercent / 100)))
    : baseFee;
}

export async function getFeeQuote(req, res, next) {
  try {
    const isStudent = req.user.roleName === 'STUDENT';
    const requestedStudentId = req.query.studentId ? String(req.query.studentId) : '';
    if (isStudent && requestedStudentId && requestedStudentId !== String(req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: you can only request your own fee quote.',
      });
    }
    const studentId = isStudent ? String(req.user.id) : requestedStudentId;
    const { courseId } = req.query;
    if (!studentId || !courseId) {
      return res.status(400).json({ success: false, message: 'studentId and courseId are required' });
    }

    const [student, course] = await Promise.all([
      User.findById(studentId).select('name email registrationFeePaid registrationFeePaidAt registrationFeeAmount').lean(),
      Course.findById(courseId).select('title code fee').lean(),
    ]);
    if (!student) return res.status(404).json({ success: false, message: 'Student not found' });
    if (!course) return res.status(404).json({ success: false, message: 'Course not found' });

    const courseFee = computeCourseFee(course);
    const alreadyPaid = Boolean(student.registrationFeePaid);
    const previouslyPaidRegistrationFee = alreadyPaid ? Number(student.registrationFeeAmount || DEFAULT_REGISTRATION_FEE) : 0;
    const registrationFeePayable = alreadyPaid ? 0 : DEFAULT_REGISTRATION_FEE;
    const totalPayable = courseFee + registrationFeePayable;

    return res.status(200).json({
      success: true,
      breakdown: {
        courseTitle: course.title,
        courseFee,
        registrationFeeStandard: DEFAULT_REGISTRATION_FEE,
        previouslyPaidRegistrationFee,
        registrationFeePayable,
        totalPayable,
        registrationFeeAlreadyPaid: alreadyPaid,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function recordFeePayment(req, res, next) {
  try {
    const { studentId, courseId, amountPaid, paymentMode, transactionRef, status, remarks } = req.body;
    if (!studentId || !courseId || !transactionRef) {
      return res.status(400).json({ success: false, message: 'studentId, courseId, and transactionRef are required' });
    }

    const paymentStatus = ['PAID', 'PENDING', 'FAILED'].includes(String(status || 'PAID').toUpperCase())
      ? String(status || 'PAID').toUpperCase()
      : 'PAID';

    const existingTx = await FeeLedger.findOne({ transactionRef: String(transactionRef).trim() }).lean();
    if (existingTx) {
      return res.status(409).json({ success: false, message: 'Duplicate transaction reference. Payment already recorded.' });
    }

    const [student, course] = await Promise.all([
      User.findById(studentId).lean(),
      Course.findById(courseId).lean(),
    ]);
    if (!student) return res.status(404).json({ success: false, message: 'Student not found' });
    if (!course) return res.status(404).json({ success: false, message: 'Course not found' });

    const courseFee = computeCourseFee(course);
    const expectedRegFee =
      paymentStatus === 'PAID' && !student.registrationFeePaid ? DEFAULT_REGISTRATION_FEE : 0;
    const expectedTotalPayable = courseFee + expectedRegFee;

    // Strict server-side payment amount validation for PAID transactions
    if (paymentStatus === 'PAID') {
      if (
        amountPaid === undefined ||
        amountPaid === null ||
        typeof amountPaid !== 'number' ||
        !Number.isFinite(amountPaid) ||
        amountPaid <= 0
      ) {
        return res.status(400).json({
          success: false,
          message: 'amountPaid must be a valid finite positive number.',
        });
      }
      if (amountPaid !== expectedTotalPayable) {
        return res.status(400).json({
          success: false,
          message: `Exact payment required: expected ₹${expectedTotalPayable}, received ₹${amountPaid}.`,
        });
      }
    }

    let registrationFeePayable = 0;
    let previouslyPaidRegistrationFee = Boolean(student.registrationFeePaid)
      ? Number(student.registrationFeeAmount || DEFAULT_REGISTRATION_FEE)
      : 0;

    // Atomic conditional update prevents concurrent duplicate registration fee collection
    if (paymentStatus === 'PAID' && !student.registrationFeePaid) {
      const updated = await User.findOneAndUpdate(
        { _id: student._id, registrationFeePaid: false },
        {
          $set: {
            registrationFeePaid: true,
            registrationFeePaidAt: new Date(),
            registrationFeeAmount: DEFAULT_REGISTRATION_FEE,
          },
        },
        { returnDocument: 'after' }
      );
      if (updated) {
        registrationFeePayable = DEFAULT_REGISTRATION_FEE;
        previouslyPaidRegistrationFee = 0;
      } else {
        previouslyPaidRegistrationFee = DEFAULT_REGISTRATION_FEE;
      }
    }

    const totalPayable = courseFee + registrationFeePayable;

    const entry = await FeeLedger.create({
      student: student._id,
      otrProfile: student.otrProfile || null,
      course: course._id,
      courseTitle: course.title,
      courseFee,
      registrationFee: registrationFeePayable,
      previouslyPaidRegistrationFee,
      totalPayable,
      amountPaid: Number(amountPaid ?? totalPayable),
      paymentMode: paymentMode || 'UPI',
      transactionRef: String(transactionRef).trim(),
      status: paymentStatus,
      remarks: String(remarks || '').trim(),
      recordedBy: req.user.id,
    });

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'FEE_PAYMENT_RECORDED',
      targetCollection: 'fee_ledgers',
      targetId: entry._id,
      details: {
        studentId: String(student._id),
        courseTitle: course.title,
        courseFee,
        registrationFee: registrationFeePayable,
        totalPayable,
        status: paymentStatus,
        transactionRef: entry.transactionRef,
      },
    });

    return res.status(201).json({
      success: true,
      message: `Payment (${paymentStatus}) recorded successfully`,
      entry,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getStudentFeeHistory(req, res, next) {
  try {
    const isStudent = req.user.roleName === 'STUDENT';
    const requestedId = req.params.studentId ? String(req.params.studentId) : '';
    if (isStudent && requestedId && requestedId !== String(req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: you can only view your own fee history.',
      });
    }
    const studentId = isStudent ? String(req.user.id) : requestedId || String(req.user.id);

    const [student, history] = await Promise.all([
      User.findById(studentId).select('name email registrationFeePaid registrationFeePaidAt registrationFeeAmount').lean(),
      FeeLedger.find({ student: studentId }).sort({ createdAt: -1 }).lean(),
    ]);
    if (!student) return res.status(404).json({ success: false, message: 'Student not found' });
    return res.status(200).json({ success: true, student, history });
  } catch (err) {
    return next(err);
  }
}

export async function decideRefundOrCancellation(req, res, next) {
  try {
    const { decision, reason } = req.body;
    if (!['RETAIN_BENEFIT', 'REVERSE_BENEFIT'].includes(decision)) {
      return res.status(400).json({
        success: false,
        message: 'decision must be RETAIN_BENEFIT or REVERSE_BENEFIT',
      });
    }
    if (!reason || !String(reason).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Mandatory reason/remarks required for refund/cancellation decision.',
      });
    }

    const entry = await FeeLedger.findById(req.params.ledgerId);
    if (!entry) return res.status(404).json({ success: false, message: 'Fee ledger entry not found' });

    const student = await User.findById(entry.student);
    if (!student) return res.status(404).json({ success: false, message: 'Student not found' });

    const prevBenefit = Boolean(student.registrationFeePaid);
    const newBenefit = decision === 'REVERSE_BENEFIT' ? false : prevBenefit;

    entry.status = 'REFUNDED';
    entry.refundDecision = {
      decision,
      reason: String(reason).trim(),
      decidedBy: req.user.id,
      decidedAt: new Date(),
      previousRegistrationFeePaid: prevBenefit,
      newRegistrationFeePaid: newBenefit,
    };
    await entry.save();

    if (decision === 'REVERSE_BENEFIT' && prevBenefit) {
      student.registrationFeePaid = false;
      student.registrationFeePaidAt = null;
      student.registrationFeeAmount = 0;
      await student.save();
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'FEE_REFUND_DECISION',
      targetCollection: 'fee_ledgers',
      targetId: entry._id,
      details: {
        studentId: String(student._id),
        decision,
        reason: String(reason).trim(),
        previousRegistrationFeePaid: prevBenefit,
        newRegistrationFeePaid: newBenefit,
      },
    });

    return res.status(200).json({
      success: true,
      message: 'Refund/cancellation decision recorded successfully',
      entry,
    });
  } catch (err) {
    return next(err);
  }
}
