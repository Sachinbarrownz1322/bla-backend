import crypto from 'crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose from 'mongoose';
import Razorpay from 'razorpay';
import { FeeLedger } from '../models/FeeLedger.js';
import { EnrollmentFee } from '../models/EnrollmentFee.js';
import { FeeInstallment } from '../models/FeeInstallment.js';
import { User } from '../models/User.js';
import { Course } from '../models/Course.js';
import { OneTimeOffer } from '../models/OneTimeOffer.js';
import { OTRProfile } from '../models/OTRProfile.js';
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
    const { courseId, enrollmentFeeId } = req.query;
    if (!studentId || (!courseId && !enrollmentFeeId)) {
      return res.status(400).json({ success: false, message: 'studentId and courseId (or enrollmentFeeId) are required' });
    }

    const snap = enrollmentFeeId
      ? await EnrollmentFee.findById(enrollmentFeeId).lean()
      : await EnrollmentFee.findOne({ student: studentId, course: courseId, status: 'ACTIVE' }).lean();

    if (snap) {
      if (isStudent && String(snap.student) !== String(req.user.id)) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: you can only request your own fee quote.',
        });
      }
      const courseDoc = await Course.findById(snap.course).select('title code').lean();
      return res.status(200).json({
        success: true,
        quoteSource: 'ENROLLMENT_SNAPSHOT',
        breakdown: {
          enrollmentFeeId: snap._id,
          enrollmentCode: snap.enrollmentCode,
          courseTitle: courseDoc?.title || 'Course',
          baseCourseFee: snap.baseCourseFee,
          promoDiscountPercent: snap.promoDiscountPercent,
          promoDiscountAmount: snap.promoDiscountAmount,
          courseFee: snap.netCourseFee,
          registrationFeeStandard: DEFAULT_REGISTRATION_FEE,
          previouslyPaidRegistrationFee: snap.previouslyPaidRegistrationFee,
          registrationFeePayable: snap.registrationFee,
          totalPayable: snap.originalTotalPayable,
          registrationFeeAlreadyPaid: snap.registrationFee === 0,
        },
      });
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

    const [student, course, activeSnap] = await Promise.all([
      User.findById(studentId).lean(),
      Course.findById(courseId).lean(),
      EnrollmentFee.findOne({ student: studentId, course: courseId, status: 'ACTIVE' }).lean(),
    ]);
    if (!student) return res.status(404).json({ success: false, message: 'Student not found' });
    if (!course) return res.status(404).json({ success: false, message: 'Course not found' });

    const courseFee = activeSnap ? activeSnap.netCourseFee : computeCourseFee(course);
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
      const isInstallmentOrPartial =
        Boolean(activeSnap) &&
        (Boolean(req.body.enrollmentFeeId) ||
          Array.isArray(req.body.allocations) ||
          amountPaid < expectedTotalPayable);

      if (isInstallmentOrPartial) {
        const summary = await computeEnrollmentSummaryData(activeSnap._id);
        if (!summary) {
          return res.status(404).json({ success: false, message: 'Enrollment fee snapshot not found.' });
        }
        if (amountPaid > summary.outstandingBalance) {
          return res.status(400).json({
            success: false,
            message: `Payment amount ₹${amountPaid} exceeds outstanding balance ₹${summary.outstandingBalance}.`,
          });
        }
      } else if (amountPaid !== expectedTotalPayable) {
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
    const paidNum = Number(amountPaid ?? totalPayable);

    let entry;
    if (activeSnap && paymentStatus === 'PAID') {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          const installmentAllocations = await allocateAmountToInstallments({
            enrollmentFeeId: activeSnap._id,
            amount: paidNum,
            explicitAllocations: Array.isArray(req.body.allocations) ? req.body.allocations : null,
            session,
          });
          const [created] = await FeeLedger.create(
            [
              {
                student: student._id,
                otrProfile: student.otrProfile || null,
                course: course._id,
                enrollmentFee: activeSnap._id,
                courseTitle: course.title,
                courseFee,
                registrationFee: registrationFeePayable,
                previouslyPaidRegistrationFee,
                totalPayable,
                amountPaid: paidNum,
                paymentMode: paymentMode || 'UPI',
                transactionRef: String(transactionRef).trim(),
                status: paymentStatus,
                remarks: String(remarks || '').trim(),
                recordedBy: req.user.id,
                installmentAllocations,
              },
            ],
            { session }
          );
          entry = created;
        });
      } finally {
        await session.endSession();
      }
    } else {
      entry = await FeeLedger.create({
        student: student._id,
        otrProfile: student.otrProfile || null,
        course: course._id,
        enrollmentFee: activeSnap?._id || null,
        courseTitle: course.title,
        courseFee,
        registrationFee: registrationFeePayable,
        previouslyPaidRegistrationFee,
        totalPayable,
        amountPaid: paidNum,
        paymentMode: paymentMode || 'UPI',
        transactionRef: String(transactionRef).trim(),
        status: paymentStatus,
        remarks: String(remarks || '').trim(),
        recordedBy: req.user.id,
      });
    }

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

    if (entry.recordedBy && String(entry.recordedBy) === String(req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'Dual approval required: the initiator of this fee entry cannot approve its refund/cancellation.',
      });
    }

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

export async function listDiscountRequests(req, res, next) {
  try {
    const statusFilter = req.query.status ? String(req.query.status).toUpperCase() : null;
    const filter = { 'discountRequest.status': { $ne: 'NONE' } };
    if (statusFilter && ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(statusFilter)) {
      filter['discountRequest.status'] = statusFilter;
    }

    const entries = await FeeLedger.find(filter)
      .populate('student', 'name email')
      .populate('course', 'title code')
      .populate('discountRequest.initiatedBy', 'name email roleName')
      .populate('discountRequest.decidedBy', 'name email roleName')
      .sort({ 'discountRequest.initiatedAt': -1, createdAt: -1 })
      .lean();

    return res.status(200).json({ success: true, count: entries.length, entries });
  } catch (err) {
    return next(err);
  }
}

export async function requestDiscount(req, res, next) {
  try {
    const { ledgerId, discountType, requestedValue, reason } = req.body;
    if (!ledgerId || !['AMOUNT', 'PERCENT'].includes(discountType)) {
      return res.status(400).json({
        success: false,
        message: 'ledgerId and discountType (AMOUNT or PERCENT) are required',
      });
    }
    const val = Number(requestedValue);
    if (!Number.isFinite(val) || val <= 0) {
      return res.status(400).json({ success: false, message: 'requestedValue must be a positive number' });
    }
    if (discountType === 'PERCENT' && val > 100) {
      return res.status(400).json({ success: false, message: 'Percentage discount cannot exceed 100%' });
    }
    if (!reason || !String(reason).trim()) {
      return res.status(400).json({ success: false, message: 'Mandatory reason is required for discount request' });
    }

    const entry = await FeeLedger.findById(ledgerId);
    if (!entry) return res.status(404).json({ success: false, message: 'Fee ledger entry not found' });

    if (entry.status !== 'PENDING') {
      return res.status(409).json({
        success: false,
        message: `Cannot request discount on ${entry.status} fee entry; completed/paid records are immutable.`,
      });
    }
    if (entry.discountRequest?.status === 'PENDING' || entry.discountRequest?.status === 'APPROVED') {
      return res.status(409).json({
        success: false,
        message: `Discount request is already ${entry.discountRequest.status} for this entry.`,
      });
    }

    const linkedSnap = entry.enrollmentFee
      ? await EnrollmentFee.findById(entry.enrollmentFee).select('promoDiscountAmount').lean()
      : await EnrollmentFee.findOne({ student: entry.student, course: entry.course, status: 'ACTIVE' })
          .select('promoDiscountAmount')
          .lean();
    if (linkedSnap && Number(linkedSnap.promoDiscountAmount || 0) > 0) {
      return res.status(409).json({
        success: false,
        message: 'Promotional discount already applied; individual discounts cannot be combined.',
      });
    }

    if (discountType === 'AMOUNT' && val > entry.courseFee) {
      return res.status(400).json({
        success: false,
        message: `Requested discount (₹${val}) cannot exceed course fee (₹${entry.courseFee}).`,
      });
    }

    entry.discountRequest = {
      status: 'PENDING',
      discountType,
      requestedValue: val,
      approvedDiscountAmount: 0,
      reason: String(reason).trim(),
      decisionRemarks: '',
      initiatedBy: req.user.id,
      initiatedAt: new Date(),
      decidedBy: null,
      decidedAt: null,
    };
    await entry.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'FEE_DISCOUNT_REQUESTED',
      targetCollection: 'fee_ledgers',
      targetId: entry._id,
      details: { discountType, requestedValue: val, reason: entry.discountRequest.reason },
    });

    return res.status(200).json({
      success: true,
      message: 'Discount request submitted for dual approval',
      entry,
    });
  } catch (err) {
    return next(err);
  }
}

export async function decideDiscount(req, res, next) {
  try {
    const { decision, remarks } = req.body;
    if (!['APPROVED', 'REJECTED', 'CANCELLED'].includes(decision)) {
      return res.status(400).json({
        success: false,
        message: 'decision must be APPROVED, REJECTED, or CANCELLED',
      });
    }

    const entry = await FeeLedger.findById(req.params.ledgerId).lean();
    if (!entry) return res.status(404).json({ success: false, message: 'Fee ledger entry not found' });

    if (entry.discountRequest?.status !== 'PENDING') {
      return res.status(409).json({
        success: false,
        message: `Discount request is not PENDING (current status: ${entry.discountRequest?.status || 'NONE'}).`,
      });
    }

    // Dual approval: initiator cannot approve/reject their own request
    if (entry.discountRequest.initiatedBy && String(entry.discountRequest.initiatedBy) === String(req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'Dual approval required: initiator cannot approve or reject their own discount request.',
      });
    }

    if (entry.status !== 'PENDING') {
      return res.status(409).json({
        success: false,
        message: `Cannot apply discount to ${entry.status} fee entry.`,
      });
    }

    let approvedAmount = 0;
    let newTotalPayable = entry.totalPayable;
    if (decision === 'APPROVED') {
      const rawDiscount =
        entry.discountRequest.discountType === 'PERCENT'
          ? Math.round((entry.courseFee * entry.discountRequest.requestedValue) / 100)
          : entry.discountRequest.requestedValue;
      approvedAmount = Math.min(entry.courseFee, Math.max(0, rawDiscount));
      newTotalPayable = Math.max(0, entry.courseFee - approvedAmount) + (entry.registrationFee || 0);
    }

    // Atomic conditional update prevents concurrent race conditions
    const updated = await FeeLedger.findOneAndUpdate(
      {
        _id: req.params.ledgerId,
        status: 'PENDING',
        'discountRequest.status': 'PENDING',
        'discountRequest.initiatedBy': { $ne: req.user.id },
      },
      {
        $set: {
          totalPayable: newTotalPayable,
          'discountRequest.status': decision,
          'discountRequest.approvedDiscountAmount': approvedAmount,
          'discountRequest.decisionRemarks': String(remarks || '').trim(),
          'discountRequest.decidedBy': req.user.id,
          'discountRequest.decidedAt': new Date(),
        },
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      return res.status(409).json({
        success: false,
        message: 'Discount request was already processed by another concurrent request.',
      });
    }

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: `FEE_DISCOUNT_${decision}`,
      targetCollection: 'fee_ledgers',
      targetId: updated._id,
      details: {
        decision,
        approvedDiscountAmount: approvedAmount,
        newTotalPayable: updated.totalPayable,
        remarks: updated.discountRequest.decisionRemarks,
      },
    });

    return res.status(200).json({
      success: true,
      message: `Discount request ${decision.toLowerCase()}`,
      entry: updated,
    });
  } catch (err) {
    return next(err);
  }
}

const razorpayClientFactoryStorage = new AsyncLocalStorage();
let razorpayClientFactoryOverride = null;

export function setRazorpayClientFactoryForTesting(factoryFn) {
  razorpayClientFactoryOverride = typeof factoryFn === 'function' ? factoryFn : null;
}

export function runWithRazorpayClientFactoryForTesting(factoryFn, fn) {
  return razorpayClientFactoryStorage.run(typeof factoryFn === 'function' ? factoryFn : null, fn);
}

function getRazorpayClient() {
  const scopedFactory = razorpayClientFactoryStorage.getStore();
  if (scopedFactory) {
    return scopedFactory();
  }
  if (razorpayClientFactoryOverride) {
    return razorpayClientFactoryOverride();
  }
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keyId || !keySecret) {
    const err = new Error('Razorpay is not configured on the server.');
    err.statusCode = 503;
    throw err;
  }
  return { client: new Razorpay({ key_id: keyId, key_secret: keySecret }), keyId, keySecret };
}

async function computeEnrollmentSummaryData(enrollmentFeeId, session = null) {
  const snap = await EnrollmentFee.findById(enrollmentFeeId).session(session || null).lean();
  if (!snap) return null;

  const [ledgerRows, installments] = await Promise.all([
    FeeLedger.find({ enrollmentFee: snap._id }).session(session || null).lean(),
    FeeInstallment.find({ enrollmentFee: snap._id }).sort({ installmentNumber: 1 }).session(session || null).lean(),
  ]);

  let approvedDiscounts = 0;
  let approvedLateFees = 0;
  let totalSuccessfulPayments = 0;
  let totalRefunded = 0;
  let totalAllocatedToInstallments = 0;

  for (const row of ledgerRows) {
    if (row.entryType === 'DISCOUNT_CREDIT' && row.status === 'PAID') {
      approvedDiscounts += Number(row.amountPaid || 0);
    } else if (row.discountRequest?.status === 'APPROVED' && Number(row.discountRequest?.approvedDiscountAmount || 0) > 0) {
      approvedDiscounts += Number(row.discountRequest.approvedDiscountAmount || 0);
    }
    if (row.entryType === 'LATE_FEE_DEBIT' && row.status === 'PAID') {
      approvedLateFees += Number(row.amountPaid || 0);
    }
    if ((row.entryType === 'PAYMENT' || !row.entryType) && row.status === 'PAID') {
      totalSuccessfulPayments += Number(row.amountPaid || 0);
      for (const alloc of row.installmentAllocations || []) {
        totalAllocatedToInstallments += Number(alloc.amount || 0);
      }
    }
    if (row.entryType === 'REFUND_REVERSAL' || (row.entryType === 'PAYMENT' && row.status === 'REFUNDED')) {
      totalRefunded += Number(row.amountPaid || 0);
    }
  }

  const originalTotalPayable = Number(snap.originalTotalPayable || 0);
  const netPayable = Math.max(0, originalTotalPayable - approvedDiscounts + approvedLateFees);
  const rawBalance = netPayable - totalSuccessfulPayments + totalRefunded;
  const outstandingBalance = Math.max(0, rawBalance);
  const unallocatedCredit = Math.max(0, totalSuccessfulPayments - totalRefunded - totalAllocatedToInstallments);

  const now = new Date();
  let paidInstallmentCount = 0;
  let pendingInstallmentCount = 0;
  let overdueInstallmentCount = 0;
  for (const inst of installments) {
    if (inst.status === 'PAID') paidInstallmentCount += 1;
    else if (inst.status !== 'CANCELLED') {
      pendingInstallmentCount += 1;
      if (inst.dueDate && new Date(inst.dueDate) < now && inst.amountPaid < inst.amountDue) {
        overdueInstallmentCount += 1;
      }
    }
  }

  return {
    enrollmentFee: snap,
    originalTotalPayable,
    approvedDiscounts,
    approvedLateFees,
    netPayable,
    totalSuccessfulPayments,
    totalRefunded,
    outstandingBalance,
    unallocatedCredit,
    installmentCount: installments.length,
    paidInstallmentCount,
    pendingInstallmentCount,
    overdueInstallmentCount,
    installments,
  };
}

export async function getFinancialOverview(req, res, next) {
  try {
    const [enrollmentAgg, ledgerAgg] = await Promise.all([
      EnrollmentFee.aggregate([
        {
          $group: {
            _id: null,
            totalEnrollments: { $sum: 1 },
            activeEnrollments: { $sum: { $cond: [{ $eq: ['$status', 'ACTIVE'] }, 1, 0] } },
            cancelledEnrollments: { $sum: { $cond: [{ $in: ['$status', ['CANCELLED', 'SHIFTED_BATCH', 'DISABLED']] }, 1, 0] } },
            completedEnrollments: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
            originalTotalPayable: {
              $sum: {
                $cond: [
                  { $in: ['$status', ['ACTIVE', 'COMPLETED']] },
                  { $ifNull: ['$originalTotalPayable', 0] },
                  0,
                ],
              },
            },
          },
        },
      ]),
      FeeLedger.aggregate([
        {
          $group: {
            _id: null,
            approvedDiscounts: {
              $sum: {
                $cond: [
                  {
                    $or: [
                      { $and: [{ $eq: ['$entryType', 'DISCOUNT_CREDIT'] }, { $eq: ['$status', 'PAID'] }] },
                      { $eq: ['$discountRequest.status', 'APPROVED'] },
                    ],
                  },
                  { $ifNull: ['$discountRequest.approvedDiscountAmount', { $ifNull: ['$amountPaid', 0] }] },
                  0,
                ],
              },
            },
            approvedLateFees: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$entryType', 'LATE_FEE_DEBIT'] }, { $eq: ['$status', 'PAID'] }] },
                  { $ifNull: ['$amountPaid', 0] },
                  0,
                ],
              },
            },
            totalSuccessfulPayments: {
              $sum: {
                $cond: [
                  { $and: [{ $in: ['$entryType', ['PAYMENT', null]] }, { $eq: ['$status', 'PAID'] }] },
                  { $ifNull: ['$amountPaid', 0] },
                  0,
                ],
              },
            },
            totalRefunded: {
              $sum: {
                $cond: [
                  {
                    $or: [
                      { $eq: ['$entryType', 'REFUND_REVERSAL'] },
                      { $and: [{ $eq: ['$entryType', 'PAYMENT'] }, { $eq: ['$status', 'REFUNDED'] }] },
                    ],
                  },
                  { $ifNull: ['$amountPaid', 0] },
                  0,
                ],
              },
            },
            pendingDiscountRequests: {
              $sum: {
                $cond: [
                  { $in: ['$discountRequest.status', ['PENDING', 'PENDING_SECOND_APPROVAL']] },
                  1,
                  0,
                ],
              },
            },
            pendingRefundRequests: {
              $sum: {
                $cond: [
                  { $in: ['$refundDecision.status', ['PENDING', 'PENDING_SECOND_APPROVAL']] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
    ]);

    const e = enrollmentAgg[0] || {};
    const l = ledgerAgg[0] || {};
    const originalTotalPayable = Number(e.originalTotalPayable || 0);
    const approvedDiscounts = Number(l.approvedDiscounts || 0);
    const approvedLateFees = Number(l.approvedLateFees || 0);
    const totalSuccessfulPayments = Number(l.totalSuccessfulPayments || 0);
    const totalRefunded = Number(l.totalRefunded || 0);
    const netPayable = Math.max(0, originalTotalPayable - approvedDiscounts + approvedLateFees);
    const outstandingBalance = Math.max(0, netPayable - totalSuccessfulPayments + totalRefunded);

    return res.status(200).json({
      success: true,
      overview: {
        totalEnrollments: Number(e.totalEnrollments || 0),
        activeEnrollments: Number(e.activeEnrollments || 0),
        cancelledEnrollments: Number(e.cancelledEnrollments || 0),
        completedEnrollments: Number(e.completedEnrollments || 0),
        originalTotalPayable,
        approvedDiscounts,
        approvedLateFees,
        netPayable,
        totalSuccessfulPayments,
        totalRefunded,
        outstandingBalance,
        pendingDiscountRequests: Number(l.pendingDiscountRequests || 0),
        pendingRefundRequests: Number(l.pendingRefundRequests || 0),
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function listRefundRequests(req, res, next) {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const status = String(req.query.status || '').trim().toUpperCase();
    const search = String(req.query.search || '').trim();

    const filter = {
      $or: [
        { entryType: 'REFUND_REVERSAL' },
        { 'refundDecision.status': { $exists: true, $ne: null } },
        { status: 'REFUNDED' },
      ],
    };
    if (status) {
      filter.$and = [
        {
          $or: [{ 'refundDecision.status': status }, { status }],
        },
      ];
    }
    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$and = [...(filter.$and || []), { transactionRef: regex }];
    }

    const [total, docs] = await Promise.all([
      FeeLedger.countDocuments(filter),
      FeeLedger.find(filter)
        .populate('student', 'name email')
        .populate('enrollmentFee', 'enrollmentCode courseTitle')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    const items = docs.map((row) => ({
      id: row._id,
      transactionRef: row.transactionRef,
      student: row.student ? { id: row.student._id, name: row.student.name, email: row.student.email } : null,
      enrollmentCode: row.enrollmentFee?.enrollmentCode || null,
      courseTitle: row.courseTitle || row.enrollmentFee?.courseTitle || null,
      amount: Number(row.amountPaid || 0),
      status: row.refundDecision?.status || row.status,
      reason: row.refundDecision?.reason || row.remarks || '',
      requestedAt: row.createdAt,
      refundDecision: row.refundDecision || null,
    }));

    return res.status(200).json({
      success: true,
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function listEnrollmentFees(req, res, next) {
  try {
    const isStudent = req.user.roleName === 'STUDENT';
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || '').trim().toUpperCase();
    const courseId = String(req.query.courseId || '').trim();
    const financialStatus = String(req.query.financialStatus || '').trim().toUpperCase();

    if (status && !['ACTIVE', 'CANCELLED', 'COMPLETED'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid enrollment status filter.' });
    }
    if (courseId && !mongoose.Types.ObjectId.isValid(courseId)) {
      return res.status(400).json({ success: false, message: 'Invalid courseId filter.' });
    }
    if (financialStatus && !['PAID', 'OUTSTANDING'].includes(financialStatus)) {
      return res.status(400).json({ success: false, message: 'Invalid financialStatus filter.' });
    }

    const filter = {};
    if (isStudent) {
      filter.student = new mongoose.Types.ObjectId(req.user.id);
    }
    if (status) filter.status = status;
    if (courseId) filter.course = new mongoose.Types.ObjectId(courseId);

    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const matchingUsers = await User.find({ $or: [{ name: regex }, { email: regex }] })
        .select('_id')
        .limit(50)
        .lean();
      const userIds = matchingUsers.map((u) => u._id);
      const orClauses = [{ enrollmentCode: regex }, { courseTitle: regex }];
      if (userIds.length > 0 && !isStudent) {
        orClauses.push({ student: { $in: userIds } });
      }
      filter.$or = orClauses;
    }

    const [total, docs] = await Promise.all([
      EnrollmentFee.countDocuments(filter),
      EnrollmentFee.find(filter)
        .populate('student', 'name email registrationFeePaid')
        .populate('course', 'title code')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    const enrollmentIds = docs.map((d) => d._id);
    const ledgerAgg = enrollmentIds.length
      ? await FeeLedger.aggregate([
          { $match: { enrollmentFee: { $in: enrollmentIds } } },
          {
            $group: {
              _id: '$enrollmentFee',
              approvedDiscounts: {
                $sum: {
                  $cond: [
                    {
                      $or: [
                        { $and: [{ $eq: ['$entryType', 'DISCOUNT_CREDIT'] }, { $eq: ['$status', 'PAID'] }] },
                        { $eq: ['$discountRequest.status', 'APPROVED'] },
                      ],
                    },
                    { $ifNull: ['$discountRequest.approvedDiscountAmount', { $ifNull: ['$amountPaid', 0] }] },
                    0,
                  ],
                },
              },
              approvedLateFees: {
                $sum: {
                  $cond: [
                    { $and: [{ $eq: ['$entryType', 'LATE_FEE_DEBIT'] }, { $eq: ['$status', 'PAID'] }] },
                    { $ifNull: ['$amountPaid', 0] },
                    0,
                  ],
                },
              },
              totalSuccessfulPayments: {
                $sum: {
                  $cond: [
                    { $and: [{ $in: ['$entryType', ['PAYMENT', null]] }, { $eq: ['$status', 'PAID'] }] },
                    { $ifNull: ['$amountPaid', 0] },
                    0,
                  ],
                },
              },
              totalRefunded: {
                $sum: {
                  $cond: [
                    {
                      $or: [
                        { $eq: ['$entryType', 'REFUND_REVERSAL'] },
                        { $and: [{ $eq: ['$entryType', 'PAYMENT'] }, { $eq: ['$status', 'REFUNDED'] }] },
                      ],
                    },
                    { $ifNull: ['$amountPaid', 0] },
                    0,
                  ],
                },
              },
            },
          },
        ])
      : [];

    const aggMap = new Map(ledgerAgg.map((a) => [String(a._id), a]));
    let items = docs.map((snap) => {
      const a = aggMap.get(String(snap._id)) || {};
      const originalTotalPayable = Number(snap.originalTotalPayable || 0);
      const approvedDiscounts = Number(a.approvedDiscounts || 0);
      const approvedLateFees = Number(a.approvedLateFees || 0);
      const totalSuccessfulPayments = Number(a.totalSuccessfulPayments || 0);
      const totalRefunded = Number(a.totalRefunded || 0);
      const netPayable = Math.max(0, originalTotalPayable - approvedDiscounts + approvedLateFees);
      const outstandingBalance = Math.max(0, netPayable - totalSuccessfulPayments + totalRefunded);

      return {
        id: snap._id,
        enrollmentCode: snap.enrollmentCode,
        student: snap.student
          ? {
              id: snap.student._id,
              name: snap.student.name,
              email: snap.student.email,
              registrationFeePaid: Boolean(snap.student.registrationFeePaid),
            }
          : null,
        course: snap.course ? { id: snap.course._id, title: snap.course.title, code: snap.course.code } : null,
        courseTitle: snap.courseTitle || snap.course?.title || '',
        enrolledAt: snap.snapshotAt || snap.createdAt,
        status: snap.status,
        originalTotalPayable,
        approvedDiscounts,
        approvedLateFees,
        netPayable,
        totalSuccessfulPayments,
        totalRefunded,
        outstandingBalance,
        currency: snap.currency || 'INR',
      };
    });

    if (financialStatus === 'PAID') {
      items = items.filter((i) => i.outstandingBalance === 0);
    } else if (financialStatus === 'OUTSTANDING') {
      items = items.filter((i) => i.outstandingBalance > 0);
    }

    return res.status(200).json({
      success: true,
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function getEnrollmentFinancialSummary(req, res, next) {
  try {
    const summary = await computeEnrollmentSummaryData(req.params.id);
    if (!summary) return res.status(404).json({ success: false, message: 'EnrollmentFee snapshot not found' });

    if (req.user.roleName === 'STUDENT' && String(summary.enrollmentFee.student) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied to this enrollment summary' });
    }

    return res.status(200).json({ success: true, summary });
  } catch (err) {
    return next(err);
  }
}

export async function createInstallmentSchedule(req, res, next) {
  const session = await mongoose.startSession();
  try {
    const { installments } = req.body;
    if (!Array.isArray(installments) || installments.length === 0) {
      return res.status(400).json({ success: false, message: 'installments array is required' });
    }

    let createdDocs = [];
    await session.withTransaction(async () => {
      const summary = await computeEnrollmentSummaryData(req.params.id, session);
      if (!summary) {
        const err = new Error('EnrollmentFee snapshot not found');
        err.statusCode = 404;
        throw err;
      }
      if (summary.enrollmentFee.status !== 'ACTIVE') {
        const err = new Error(`Cannot create schedule for ${summary.enrollmentFee.status} enrollment`);
        err.statusCode = 409;
        throw err;
      }
      if (summary.installments.length > 0) {
        const err = new Error('Installment schedule already exists for this enrollment');
        err.statusCode = 409;
        throw err;
      }

      let totalScheduled = 0;
      const toInsert = installments.map((item, idx) => {
        const amt = Number(item.amountDue);
        const due = new Date(item.dueDate);
        if (!Number.isFinite(amt) || amt <= 0) {
          const err = new Error(`Installment #${idx + 1} amountDue must be positive`);
          err.statusCode = 400;
          throw err;
        }
        if (Number.isNaN(due.getTime())) {
          const err = new Error(`Installment #${idx + 1} has invalid dueDate`);
          err.statusCode = 400;
          throw err;
        }
        totalScheduled += amt;
        return {
          enrollmentFee: summary.enrollmentFee._id,
          student: summary.enrollmentFee.student,
          installmentNumber: idx + 1,
          amountDue: amt,
          amountPaid: 0,
          dueDate: due,
          status: idx === 0 ? 'DUE' : 'UPCOMING',
        };
      });

      if (Math.round(totalScheduled) !== Math.round(summary.netPayable)) {
        const err = new Error(
          `Sum of installments (₹${totalScheduled}) must equal netPayable (₹${summary.netPayable}).`
        );
        err.statusCode = 400;
        throw err;
      }

      createdDocs = await FeeInstallment.insertMany(toInsert, { session });
    });

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'INSTALLMENT_SCHEDULE_CREATED',
      targetCollection: 'fee_installments',
      targetId: req.params.id,
      details: { count: createdDocs.length },
    });

    return res.status(201).json({ success: true, installments: createdDocs });
  } catch (err) {
    return next(err);
  } finally {
    await session.endSession();
  }
}

export async function rescheduleInstallment(req, res, next) {
  try {
    const { newDueDate, reason } = req.body;
    const due = new Date(newDueDate);
    if (!newDueDate || Number.isNaN(due.getTime())) {
      return res.status(400).json({ success: false, message: 'Valid newDueDate is required' });
    }
    if (!reason || !String(reason).trim()) {
      return res.status(400).json({ success: false, message: 'Mandatory reason is required for rescheduling' });
    }

    const inst = await FeeInstallment.findById(req.params.installmentId);
    if (!inst) return res.status(404).json({ success: false, message: 'Installment not found' });
    if (['PAID', 'CANCELLED'].includes(inst.status)) {
      return res.status(409).json({ success: false, message: `Cannot reschedule ${inst.status} installment` });
    }

    inst.dueDateHistory.push({
      previousDueDate: inst.dueDate,
      newDueDate: due,
      reason: String(reason).trim(),
      changedBy: req.user.id,
      changedAt: new Date(),
    });
    inst.dueDate = due;
    await inst.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'INSTALLMENT_RESCHEDULED',
      targetCollection: 'fee_installments',
      targetId: inst._id,
      details: { newDueDate: due, reason: String(reason).trim() },
    });

    return res.status(200).json({ success: true, installment: inst });
  } catch (err) {
    return next(err);
  }
}

async function allocateAmountToInstallments({ enrollmentFeeId, amount, explicitAllocations = null, session }) {
  const installments = await FeeInstallment.find({
    enrollmentFee: enrollmentFeeId,
    status: { $nin: ['PAID', 'CANCELLED'] },
  })
    .sort({ installmentNumber: 1 })
    .session(session);

  if (installments.length === 0) return [];

  const allocations = [];
  if (Array.isArray(explicitAllocations) && explicitAllocations.length > 0) {
    const seenIds = new Set();
    for (const reqAlloc of explicitAllocations) {
      const normalizedId = String(reqAlloc?.installmentId || '').trim();
      if (!normalizedId || seenIds.has(normalizedId)) {
        const err = new Error('Duplicate or missing installmentId in allocations array.');
        err.statusCode = 400;
        throw err;
      }
      seenIds.add(normalizedId);
    }

    const instMap = new Map(installments.map((i) => [String(i._id), i]));
    let sum = 0;
    for (const reqAlloc of explicitAllocations) {
      const inst = instMap.get(String(reqAlloc.installmentId));
      const allocAmt = Number(reqAlloc.amount);
      if (!inst || !Number.isFinite(allocAmt) || allocAmt <= 0) {
        const err = new Error('Invalid installment allocation');
        err.statusCode = 400;
        throw err;
      }
      const remaining = inst.amountDue - inst.amountPaid;
      if (allocAmt > remaining) {
        const err = new Error(`Allocation ₹${allocAmt} exceeds remaining balance ₹${remaining} on installment #${inst.installmentNumber}`);
        err.statusCode = 400;
        throw err;
      }
      inst.amountPaid += allocAmt;
      inst.status = inst.amountPaid >= inst.amountDue ? 'PAID' : 'PARTIAL';
      await inst.save({ session });
      allocations.push({ installment: inst._id, amount: allocAmt });
      sum += allocAmt;
    }
    if (Math.round(sum) !== Math.round(amount)) {
      const err = new Error(`Allocation total (₹${sum}) must equal payment amount (₹${amount})`);
      err.statusCode = 400;
      throw err;
    }
    return allocations;
  }

  let remainingToAllocate = amount;
  for (const inst of installments) {
    if (remainingToAllocate <= 0) break;
    const balance = inst.amountDue - inst.amountPaid;
    if (balance <= 0) continue;
    const apply = Math.min(balance, remainingToAllocate);
    inst.amountPaid += apply;
    inst.status = inst.amountPaid >= inst.amountDue ? 'PAID' : 'PARTIAL';
    await inst.save({ session });
    allocations.push({ installment: inst._id, amount: apply });
    remainingToAllocate -= apply;
  }
  return allocations;
}

export async function createEnrollmentRazorpayOrder(req, res, next) {
  try {
    const { enrollmentFeeId, installmentId } = req.body;
    if (!enrollmentFeeId) return res.status(400).json({ success: false, message: 'enrollmentFeeId is required' });

    const summary = await computeEnrollmentSummaryData(enrollmentFeeId);
    if (!summary) return res.status(404).json({ success: false, message: 'EnrollmentFee not found' });
    if (String(summary.enrollmentFee.student) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied to this enrollment' });
    }
    if (summary.outstandingBalance <= 0) {
      return res.status(409).json({ success: false, message: 'No outstanding balance remaining' });
    }

    let amountINR = summary.outstandingBalance;
    if (installmentId) {
      const inst = summary.installments.find((i) => String(i._id) === String(installmentId));
      if (!inst || inst.status === 'PAID' || inst.status === 'CANCELLED') {
        return res.status(400).json({ success: false, message: 'Invalid or already paid installment' });
      }
      amountINR = Math.max(0, inst.amountDue - inst.amountPaid);
    }

    const { client, keyId } = getRazorpayClient();
    const order = await client.orders.create({
      amount: Math.round(amountINR * 100),
      currency: summary.enrollmentFee.currency || 'INR',
      receipt: `ENR_${String(summary.enrollmentFee.enrollmentCode).slice(-12)}_${Date.now().toString().slice(-6)}`,
    });

    return res.status(200).json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      amountINR,
      currency: order.currency,
      keyId,
    });
  } catch (err) {
    return next(err);
  }
}

export async function createRegistrationRazorpayOrder(req, res, next) {
  try {
    const student = await User.findById(req.user.id).select('registrationFeePaid').lean();
    if (!student) return res.status(404).json({ success: false, message: 'Student not found' });
    if (student.registrationFeePaid) {
      return res.status(409).json({ success: false, message: 'Registration fee is already paid.' });
    }
    const { client, keyId } = getRazorpayClient();
    const amountPaise = DEFAULT_REGISTRATION_FEE * 100;
    const order = await client.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt: `reg_${String(req.user.id).slice(-8)}_${Date.now()}`,
      notes: { studentId: String(req.user.id), purpose: 'REGISTRATION_FEE' },
    });
    return res.status(200).json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      amountINR: DEFAULT_REGISTRATION_FEE,
      currency: order.currency,
      keyId,
    });
  } catch (err) {
    return next(err);
  }
}

export async function verifyRegistrationRazorpayPayment(req, res, next) {
  const session = await mongoose.startSession();
  try {
    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;
    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      return res.status(400).json({ success: false, message: 'Missing Razorpay verification fields' });
    }
    const { client, keySecret } = getRazorpayClient();
    const expectedSig = crypto.createHmac('sha256', keySecret).update(`${razorpayOrderId}|${razorpayPaymentId}`).digest('hex');
    if (expectedSig !== razorpaySignature) {
      return res.status(400).json({ success: false, message: 'Invalid Razorpay signature' });
    }
    const existing = await FeeLedger.findOne({ transactionRef: razorpayPaymentId }).lean();
    if (existing) {
      return res.status(409).json({ success: false, message: 'Payment already recorded', entry: existing });
    }
    const student = await User.findById(req.user.id).select('registrationFeePaid').lean();
    if (!student) return res.status(404).json({ success: false, message: 'Student not found' });
    if (student.registrationFeePaid) {
      return res.status(409).json({ success: false, message: 'Registration fee is already paid.' });
    }
    const [payment, order] = await Promise.all([
      client.payments.fetch(razorpayPaymentId),
      typeof client.orders?.fetch === 'function' ? client.orders.fetch(razorpayOrderId) : Promise.resolve(null),
    ]);
    const expectedPaise = DEFAULT_REGISTRATION_FEE * 100;
    if (
      !payment ||
      (payment.id && payment.id !== razorpayPaymentId) ||
      payment.order_id !== razorpayOrderId ||
      payment.status !== 'captured' ||
      Number(payment.amount) !== expectedPaise ||
      String(payment.currency || '').toUpperCase() !== 'INR'
    ) {
      return res.status(400).json({ success: false, message: 'Razorpay registration payment not verified/captured' });
    }
    if (order) {
      if (Number(order.amount) !== expectedPaise || (order.notes?.studentId && String(order.notes.studentId) !== String(req.user.id)) || (order.notes?.purpose && order.notes.purpose !== 'REGISTRATION_FEE')) {
        return res.status(403).json({ success: false, message: 'Razorpay order mismatch' });
      }
    }
    let createdEntry;
    await session.withTransaction(async () => {
      await User.updateOne(
        { _id: req.user.id, registrationFeePaid: { $ne: true } },
        { $set: { registrationFeePaid: true, registrationFeeAmount: DEFAULT_REGISTRATION_FEE, registrationFeePaidAt: new Date() } },
        { session }
      );
      const [entry] = await FeeLedger.create(
        [{
          student: req.user.id,
          entryType: 'PAYMENT',
          courseTitle: 'Training Registration Fee',
          courseFee: 0,
          registrationFee: DEFAULT_REGISTRATION_FEE,
          previouslyPaidRegistrationFee: 0,
          totalPayable: DEFAULT_REGISTRATION_FEE,
          amountPaid: DEFAULT_REGISTRATION_FEE,
          paymentMode: 'RAZORPAY',
          transactionRef: razorpayPaymentId,
          status: 'PAID',
          recordedBy: req.user.id,
        }],
        { session }
      );
      createdEntry = entry;
    });
    return res.status(201).json({ success: true, entry: createdEntry });
  } catch (err) {
    if (err?.code === 11000 && (err?.keyPattern?.transactionRef || err?.keyValue?.transactionRef)) {
      return res.status(409).json({ success: false, message: 'Payment already recorded' });
    }
    return next(err);
  } finally {
    await session.endSession();
  }
}

export async function verifyEnrollmentRazorpayWebhook(req, res, next) {
  try {
    const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    if (!webhookSecret) {
      return res.status(503).json({ success: false, message: 'Razorpay webhook secret is not configured.' });
    }
    const signature = String(req.headers['x-razorpay-signature'] || '');
    const rawPayload = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
    const expected = crypto.createHmac('sha256', webhookSecret).update(rawPayload).digest('hex');
    const isValidSignature = /^[a-f\d]{64}$/i.test(signature) && crypto.timingSafeEqual(
      Buffer.from(expected, 'hex'),
      Buffer.from(signature, 'hex')
    );
    if (!isValidSignature) {
      return res.status(400).json({ success: false, message: 'Invalid webhook signature.' });
    }

    const event = Buffer.isBuffer(req.body) ? JSON.parse(rawPayload.toString('utf8')) : req.body;
    const eventType = event?.event;
    const paymentEntity = event?.payload?.payment?.entity;
    const paymentId = paymentEntity?.id;
    if (!paymentId) {
      return res.status(200).json({ success: true, ignored: true });
    }

    const existing = await FeeLedger.findOne({ transactionRef: paymentId }).lean();
    if (existing) {
      return res.status(200).json({ success: true, duplicate: true });
    }

    if (eventType === 'payment.failed') {
      return res.status(200).json({ success: true, acknowledged: 'payment.failed' });
    }

    if (eventType !== 'payment.captured') {
      return res.status(200).json({ success: true, event: eventType, ignored: true });
    }

    if (paymentEntity.status !== 'captured' || String(paymentEntity.currency || '').toUpperCase() !== 'INR') {
      return res.status(400).json({ success: false, message: 'Webhook payment is not captured in INR.' });
    }

    const notes = paymentEntity.notes || {};
    const session = await mongoose.startSession();
    try {
      if (notes.purpose === 'REGISTRATION_FEE' && notes.studentId) {
        if (Number(paymentEntity.amount) !== DEFAULT_REGISTRATION_FEE * 100) {
          return res.status(400).json({ success: false, message: 'Invalid registration fee amount.' });
        }
        const [student, hasEnrollment] = await Promise.all([
          User.findById(notes.studentId).select('registrationFeePaid').lean(),
          EnrollmentFee.exists({ student: notes.studentId, status: { $in: ['ACTIVE', 'COMPLETED'] } }),
        ]);
        if (!student || !hasEnrollment) {
          return res.status(400).json({ success: false, message: 'Student or batch allotment not found for registration fee.' });
        }
        if (student.registrationFeePaid) {
          return res.status(200).json({ success: true, duplicate: true });
        }
        await session.withTransaction(async () => {
          await User.updateOne(
            { _id: notes.studentId, registrationFeePaid: { $ne: true } },
            { $set: { registrationFeePaid: true, registrationFeeAmount: DEFAULT_REGISTRATION_FEE, registrationFeePaidAt: new Date() } },
            { session }
          );
          await FeeLedger.create(
            [{
              student: notes.studentId,
              entryType: 'PAYMENT',
              courseTitle: 'Training Registration Fee',
              courseFee: 0,
              registrationFee: DEFAULT_REGISTRATION_FEE,
              previouslyPaidRegistrationFee: 0,
              totalPayable: DEFAULT_REGISTRATION_FEE,
              amountPaid: DEFAULT_REGISTRATION_FEE,
              paymentMode: 'RAZORPAY',
              transactionRef: paymentId,
              status: 'PAID',
              recordedBy: notes.studentId,
            }],
            { session }
          );
        });
        return res.status(200).json({ success: true, reconciled: 'REGISTRATION_FEE' });
      }

      if (notes.enrollmentFeeId) {
        const snap = await EnrollmentFee.findById(notes.enrollmentFeeId).lean();
        if (!snap) {
          return res.status(400).json({ success: false, message: 'EnrollmentFee not found for webhook reconciliation.' });
        }
        const amountPaid = Math.round(Number(paymentEntity.amount || 0) / 100);
        const summary = await computeEnrollmentSummaryData(snap._id);
        if (!Number.isFinite(amountPaid) || amountPaid <= 0 || (summary && amountPaid > summary.outstandingBalance)) {
          return res.status(400).json({ success: false, message: 'Webhook payment amount exceeds outstanding balance.' });
        }
        await session.withTransaction(async () => {
          const allocations = await allocateAmountToInstallments({
            enrollmentFeeId: snap._id,
            amount: amountPaid,
            explicitAllocations: notes.installmentId ? [{ installmentId: notes.installmentId, amount: amountPaid }] : null,
            session,
          });
          await FeeLedger.create(
            [{
              student: snap.student,
              otrProfile: snap.otrProfile || null,
              course: snap.course,
              enrollmentFee: snap._id,
              entryType: 'PAYMENT',
              courseTitle: snap.courseTitle,
              courseFee: snap.netCourseFee,
              registrationFee: snap.registrationFee,
              previouslyPaidRegistrationFee: snap.previouslyPaidRegistrationFee,
              totalPayable: snap.originalTotalPayable,
              amountPaid,
              paymentMode: 'RAZORPAY',
              transactionRef: paymentId,
              status: 'PAID',
              installmentAllocations: allocations,
              recordedBy: snap.student,
            }],
            { session }
          );
        });
        return res.status(200).json({ success: true, reconciled: 'COURSE_FEE' });
      }

      return res.status(400).json({ success: false, message: 'Missing payment reconciliation metadata.' });
    } catch (txErr) {
      if (txErr?.code === 11000 && (txErr?.keyPattern?.transactionRef || txErr?.keyValue?.transactionRef)) {
        return res.status(200).json({ success: true, duplicate: true });
      }
      throw txErr;
    } finally {
      await session.endSession();
    }
  } catch (err) {
    return next(err);
  }
}

export async function getFeeReceipt(req, res, next) {
  try {
    const entry = await FeeLedger.findById(req.params.ledgerId)
      .populate('student', 'name email')
      .populate('enrollmentFee', 'enrollmentCode courseTitle currency')
      .lean();
    if (!entry) {
      return res.status(404).json({ success: false, message: 'Payment record not found.' });
    }
    if (req.user.roleName === 'STUDENT' && String(entry.student?._id || entry.student) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    if (entry.status !== 'PAID') {
      return res.status(400).json({ success: false, message: 'Receipt is only available for verified PAID transactions.' });
    }

    const receiptNumber = `BLA-RCP-${String(entry._id).slice(-8).toUpperCase()}`;
    const feeType = entry.enrollmentFee ? 'COURSE_FEE' : 'REGISTRATION_OR_LEGACY_FEE';
    const studentName = entry.student?.name || 'Student';
    const courseTitle = entry.courseTitle || entry.enrollmentFee?.courseTitle || 'N/A';
    const amountStr = `INR ${Number(entry.amountPaid || 0)}`;
    const paidDate = entry.createdAt ? new Date(entry.createdAt).toISOString().slice(0, 10) : '';

    const lines = [
      'BARROWNZ LEARNING ACADEMY (BLA) - PAYMENT RECEIPT',
      `Receipt Number: ${receiptNumber}`,
      `Student: ${studentName}`,
      `Fee Type: ${feeType}`,
      `Course: ${courseTitle}`,
      `Amount Paid: ${amountStr}`,
      `Payment Mode: ${entry.paymentMode || 'N/A'}`,
      `Transaction Ref: ${entry.transactionRef}`,
      `Status: ${entry.status}`,
      `Date: ${paidDate}`,
    ];
    const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const textOps = lines.map((l, i) => `BT /F1 11 Tf 50 ${750 - i * 20} Td (${esc(l)}) Tj ET`).join('\n');
    const streamLen = Buffer.byteLength(textOps, 'utf8');
    const objects = [
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
      `4 0 obj << /Length ${streamLen} >> stream\n${textOps}\nendstream endobj`,
      '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (const obj of objects) {
      offsets.push(Buffer.byteLength(pdf, 'utf8'));
      pdf += obj + '\n';
    }
    const xrefPos = Buffer.byteLength(pdf, 'utf8');
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${receiptNumber}.pdf"`);
    return res.status(200).send(Buffer.from(pdf, 'utf8'));
  } catch (err) {
    return next(err);
  }
}

export async function verifyEnrollmentRazorpayPayment(req, res, next) {
  const session = await mongoose.startSession();
  try {
    const { enrollmentFeeId, installmentId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;
    if (!enrollmentFeeId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      return res.status(400).json({ success: false, message: 'Missing Razorpay verification fields' });
    }

    const { client, keySecret } = getRazorpayClient();
    const expectedSig = crypto.createHmac('sha256', keySecret).update(`${razorpayOrderId}|${razorpayPaymentId}`).digest('hex');
    if (expectedSig !== razorpaySignature) {
      return res.status(400).json({ success: false, message: 'Invalid Razorpay signature' });
    }

    const existing = await FeeLedger.findOne({ transactionRef: razorpayPaymentId }).lean();
    if (existing) {
      return res.status(409).json({ success: false, message: 'Payment already recorded', entry: existing });
    }

    const snapPre = await EnrollmentFee.findById(enrollmentFeeId).lean();
    if (!snapPre) {
      return res.status(404).json({ success: false, message: 'Enrollment fee snapshot not found' });
    }
    if (req.user.roleName === 'STUDENT' && String(snapPre.student) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized enrollment' });
    }

    const [payment, order] = await Promise.all([
      client.payments.fetch(razorpayPaymentId),
      typeof client.orders?.fetch === 'function' ? client.orders.fetch(razorpayOrderId) : Promise.resolve(null),
    ]);
    if (
      !payment ||
      (payment.id && payment.id !== razorpayPaymentId) ||
      payment.order_id !== razorpayOrderId ||
      payment.status !== 'captured' ||
      (payment.currency && String(payment.currency).toUpperCase() !== String(snapPre.currency || 'INR').toUpperCase())
    ) {
      return res.status(400).json({ success: false, message: 'Razorpay payment not verified/captured' });
    }
    if (order) {
      if (Number(payment.amount) !== Number(order.amount)) {
        return res.status(400).json({ success: false, message: 'Razorpay payment amount does not match order amount' });
      }
      if (String(payment.currency || '').toUpperCase() !== String(order.currency || 'INR').toUpperCase()) {
        return res.status(400).json({ success: false, message: 'Razorpay payment currency does not match order currency' });
      }
      if (order.notes?.enrollmentFeeId && String(order.notes.enrollmentFeeId) !== String(snapPre._id)) {
        return res.status(403).json({ success: false, message: 'Razorpay order does not belong to this enrollment' });
      }
      if (order.notes?.studentId && String(order.notes.studentId) !== String(snapPre.student)) {
        return res.status(403).json({ success: false, message: 'Razorpay order does not belong to this student' });
      }
    }
    const amountPaid = Math.round(Number(payment.amount || 0) / 100);
    const summaryPre = await computeEnrollmentSummaryData(snapPre._id);
    if (!Number.isFinite(amountPaid) || amountPaid <= 0 || (summaryPre && amountPaid > summaryPre.outstandingBalance)) {
      return res.status(400).json({
        success: false,
        message: `Payment amount ₹${amountPaid} exceeds outstanding balance ₹${summaryPre?.outstandingBalance ?? 0}.`,
      });
    }

    let createdEntry;
    await session.withTransaction(async () => {
      const snap = await EnrollmentFee.findById(enrollmentFeeId).session(session).lean();
      if (!snap || String(snap.student) !== String(req.user.id)) {
        const err = new Error('Unauthorized enrollment');
        err.statusCode = 403;
        throw err;
      }

      const allocations = await allocateAmountToInstallments({
        enrollmentFeeId: snap._id,
        amount: amountPaid,
        explicitAllocations: installmentId ? [{ installmentId, amount: amountPaid }] : null,
        session,
      });

      const [entry] = await FeeLedger.create(
        [
          {
            student: snap.student,
            otrProfile: snap.otrProfile || null,
            course: snap.course,
            enrollmentFee: snap._id,
            entryType: 'PAYMENT',
            courseFee: snap.netCourseFee,
            registrationFee: snap.registrationFee,
            previouslyPaidRegistrationFee: snap.previouslyPaidRegistrationFee,
            totalPayable: snap.originalTotalPayable,
            amountPaid,
            paymentMode: 'RAZORPAY',
            transactionRef: razorpayPaymentId,
            status: 'PAID',
            installmentAllocations: allocations,
            recordedBy: req.user.id,
          },
        ],
        { session }
      );
      createdEntry = entry;
    });

    return res.status(201).json({ success: true, entry: createdEntry });
  } catch (err) {
    const isDuplicateTxRef =
      err?.code === 11000 &&
      (Boolean(err?.keyPattern?.transactionRef) || Boolean(err?.keyValue?.transactionRef));
    if (isDuplicateTxRef) {
      return res.status(409).json({ success: false, message: 'Payment already recorded' });
    }
    return next(err);
  } finally {
    await session.endSession();
  }
}

export async function getRegistrationPayments(_req, res, next) {
  try {
    const students = await User.find({ roleName: 'STUDENT', registrationFeePaid: true })
      .select('name email phone registrationFeeAmount registrationFeePaid registrationFeePaidAt')
      .sort({ registrationFeePaidAt: -1 })
      .limit(200)
      .lean();
    return res.status(200).json({
      success: true,
      payments: students.map((s) => ({
        _id: s._id,
        name: s.name,
        email: s.email,
        phone: s.phone,
        amount: s.registrationFeeAmount || DEFAULT_REGISTRATION_FEE,
        paidAt: s.registrationFeePaidAt,
      })),
    });
  } catch (err) {
    return next(err);
  }
}

export async function cancelEnrollmentFee(req, res, next) {
  try {
    const { enrollmentFeeId } = req.params;
    const reason = String(req.body?.reason || '').trim();
    if (!reason) {
      return res.status(400).json({ success: false, message: 'Please provide a reason or note for cancelling/leaving.' });
    }
    const ef = await EnrollmentFee.findById(enrollmentFeeId);
    if (!ef) {
      return res.status(404).json({ success: false, message: 'Enrollment fee record not found.' });
    }
    if (ef.status === 'CANCELLED') {
      return res.status(409).json({ success: false, message: 'Enrollment fee is already cancelled.' });
    }
    ef.status = 'CANCELLED';
    ef.cancellationReason = reason;
    ef.cancelledAt = new Date();
    ef.cancelledBy = req.user.id;
    await ef.save();
    await FeeInstallment.updateMany(
      { enrollmentFee: ef._id, status: { $nin: ['PAID', 'CANCELLED'] } },
      { $set: { status: 'CANCELLED' } }
    );
    return res.status(200).json({ success: true, message: 'Enrollment fee marked as CANCELLED.', enrollmentFee: ef });
  } catch (err) {
    return next(err);
  }
}

export async function restoreEnrollmentFee(req, res, next) {
  try {
    const { enrollmentFeeId } = req.params;
    const ef = await EnrollmentFee.findById(enrollmentFeeId);
    if (!ef) {
      return res.status(404).json({ success: false, message: 'Enrollment fee record not found.' });
    }
    if (ef.status !== 'CANCELLED') {
      return res.status(409).json({ success: false, message: 'Only cancelled enrollment fees can be restored.' });
    }
    ef.status = 'ACTIVE';
    ef.cancellationReason = '';
    ef.cancelledAt = null;
    ef.cancelledBy = null;
    await ef.save();
    await FeeInstallment.updateMany(
      { enrollmentFee: ef._id, status: 'CANCELLED' },
      { $set: { status: 'PENDING' } }
    );
    return res.status(200).json({ success: true, message: 'Enrollment fee restored to ACTIVE.', enrollmentFee: ef });
  } catch (err) {
    return next(err);
  }
}

export async function updateEnrollmentFeeStatus(req, res, next) {
  try {
    const { enrollmentFeeId } = req.params;
    const status = String(req.body?.status || '').trim().toUpperCase();
    const reason = String(req.body?.reason || '').trim();
    if (!['ACTIVE', 'CANCELLED', 'SHIFTED_BATCH', 'DISABLED'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status. Allowed: ACTIVE, CANCELLED, SHIFTED_BATCH, DISABLED.' });
    }
    const ef = await EnrollmentFee.findById(enrollmentFeeId);
    if (!ef) {
      return res.status(404).json({ success: false, message: 'Enrollment fee record not found.' });
    }
    ef.status = status;
    if (status === 'ACTIVE') {
      ef.cancellationReason = '';
      ef.cancelledAt = null;
      ef.cancelledBy = null;
      await ef.save();
      await FeeInstallment.updateMany(
        { enrollmentFee: ef._id, status: 'CANCELLED' },
        { $set: { status: 'PENDING' } }
      );
    } else {
      if (reason) ef.cancellationReason = reason;
      ef.cancelledAt = new Date();
      ef.cancelledBy = req.user.id;
      await ef.save();
      await FeeInstallment.updateMany(
        { enrollmentFee: ef._id, status: { $nin: ['PAID', 'CANCELLED'] } },
        { $set: { status: 'CANCELLED' } }
      );
    }
    return res.status(200).json({ success: true, message: `Status updated to ${status}.`, enrollmentFee: ef });
  } catch (err) {
    return next(err);
  }
}

export async function getAdminPaymentHistory(_req, res, next) {
  try {
    const [transactions, upcomingInstallments] = await Promise.all([
      FeeLedger.find({ entryType: { $in: ['PAYMENT', null] } })
        .populate('student', 'name email phone')
        .populate('enrollmentFee', 'enrollmentCode courseTitle status')
        .sort({ paidAt: -1, createdAt: -1 })
        .limit(500)
        .lean(),
      FeeInstallment.find({ status: { $in: ['PENDING', 'DUE', 'OVERDUE', 'UPCOMING'] } })
        .populate('student', 'name email phone')
        .populate('enrollmentFee', 'enrollmentCode courseTitle status')
        .sort({ dueDate: 1 })
        .limit(300)
        .lean(),
    ]);
    return res.status(200).json({
      success: true,
      transactions,
      upcomingInstallments,
    });
  } catch (err) {
    return next(err);
  }
}

export async function sendInstallmentReminder(req, res, next) {
  try {
    const inst = await FeeInstallment.findById(req.params.installmentId)
      .populate('student', 'name email')
      .populate('enrollmentFee', 'courseTitle enrollmentCode')
      .lean();
    if (!inst) {
      return res.status(404).json({ success: false, message: 'Installment not found.' });
    }
    if (inst.status === 'PAID' || inst.status === 'CANCELLED') {
      return res.status(409).json({ success: false, message: `Installment is already ${inst.status}.` });
    }
    const toEmail = inst.student?.email;
    if (!toEmail) {
      return res.status(400).json({ success: false, message: 'Student email not found.' });
    }
    const dueStr = inst.dueDate ? new Date(inst.dueDate).toLocaleDateString('en-IN') : 'soon';
    const studentName = inst.student?.name || 'Student';
    const courseName = inst.enrollmentFee?.courseTitle || 'your course';
    await sendEmail({
      to: toEmail,
      subject: `Fee Installment Reminder — ${courseName}`,
      text: `Dear ${studentName},\n\nThis is a friendly reminder for your upcoming fee installment of ₹${inst.amountDue} for ${courseName}, due on ${dueStr}.\n\nPlease pay via your Student Panel (Fees & Payments).\n\nRegards,\nBarrownz Learning Academy`,
      html: `<div style="background:#f3f4f6;padding:24px;font-family:Arial,sans-serif;">
        <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;">
          <div style="background:#333333;color:#ffffff;padding:20px;text-align:center;font-size:20px;font-weight:bold;">BLA Fee Reminder</div>
          <div style="padding:24px;color:#1f2937;font-size:14px;line-height:1.6;">
            <p>Dear ${studentName},</p>
            <p>This is a friendly reminder for your upcoming course fee installment. Please complete your payment via the Student Panel (Fees &amp; Payments).</p>
            <p>If you have any queries, feel free to reach out to our support team at +91 9076760009, +91 9076760003.</p>
            <div style="border:1px solid #e5e7eb;padding:16px;margin-top:16px;">
              <p style="margin:0 0 8px;font-weight:bold;">Installment Information</p>
              <p style="margin:4px 0;"><strong>Course Name:</strong> ${courseName}</p>
              <p style="margin:4px 0;"><strong>Enrollment Code:</strong> ${inst.enrollmentFee?.enrollmentCode || '—'}</p>
              <p style="margin:4px 0;"><strong>Installment Amount:</strong> ₹${inst.amountDue}/-</p>
              <p style="margin:4px 0;"><strong>Due Date:</strong> ${dueStr}</p>
            </div>
          </div>
          <div style="background:#f3f4f6;padding:16px;text-align:center;font-size:12px;color:#4b5563;">
            <p style="margin:4px 0;font-weight:bold;">Barrownz Learning Academy</p>
            <p style="margin:4px 0;">Email: support@barrownz.com</p>
            <p style="margin:4px 0;">Website: www.barrownzlearning.com</p>
            <p style="margin:8px 0 0;font-weight:bold;">Thank You!</p>
          </div>
        </div>
      </div>`,
    });
    return res.status(200).json({ success: true, message: `Installment reminder sent to ${toEmail}.` });
  } catch (err) {
    return next(err);
  }
}


export async function listOtrStudentsForAdmission(req, res, next) {
  try {
    const search = String(req.query.search || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || 'ALL').trim().toUpperCase();
    const profiles = await OTRProfile.find({})
      .populate('user', 'name email phone isActive')
      .sort({ createdAt: -1 })
      .lean();

    const enrollments = await EnrollmentFee.find({ status: { $ne: 'CANCELLED' } })
      .populate('course', 'title code')
      .populate('batch', 'name code')
      .lean();

    const enrollmentByStudent = new Map();
    for (const enr of enrollments) {
      const key = String(enr.student);
      if (!enrollmentByStudent.has(key)) enrollmentByStudent.set(key, []);
      enrollmentByStudent.get(key).push(enr);
    }

    const mapped = profiles
      .filter((p) => {
        if (!search) return true;
        const hay = [p.fullName, p.user?.name, p.otrNumber, p.email, p.user?.email, p.phone, p.user?.phone, p.collegeName]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(search);
      })
      .map((p) => {
        const studentId = String(p.user?._id || p.user || '');
        const studentEnrollments = enrollmentByStudent.get(studentId) || [];
        return {
          _id: p._id,
          studentId,
          otrNumber: p.otrNumber,
          name: p.fullName || p.user?.name || 'Student',
          email: p.email || p.user?.email || '',
          phone: p.phone || p.user?.phone || '',
          collegeName: p.collegeName || '',
          courseStream: p.courseStream || '',
          verificationStatus: p.verificationStatus || 'SUBMITTED',
          registrationFeeAmount: Number(p.registrationFeeAmount || 500),
          registrationFeeStatus: p.registrationFeeStatus || 'PENDING',
          createdAt: p.createdAt,
          enrollments: studentEnrollments,
          admissionStatus:
            studentEnrollments.length === 0
              ? 'ADMISSION_PENDING'
              : studentEnrollments[0].admissionStatus || (studentEnrollments[0].batch ? 'ENROLLED' : 'WAITING_FOR_BATCH'),
        };
      })
      .filter((item) => {
        if (statusFilter === 'PAID') return item.registrationFeeStatus === 'PAID';
        if (statusFilter === 'PENDING') return item.registrationFeeStatus !== 'PAID';
        if (statusFilter === 'CONVERTED') return item.enrollments.length > 0;
        if (statusFilter === 'NOT_CONVERTED') return item.enrollments.length === 0;
        return true;
      });

    return res.status(200).json({ success: true, students: mapped });
  } catch (err) {
    return next(err);
  }
}

export async function createAdmissionEnrollment(req, res, next) {
  try {
    const {
      studentId,
      otrProfileId = null,
      courseId,
      batchId = null,
      manualCourseFee,
      configuredCourseFee = null,
      feeModificationReason = '',
      admissionRemarks = '',
      initialPayment = null,
    } = req.body || {};

    if (!studentId || !courseId) {
      return res.status(400).json({ success: false, message: 'studentId and courseId are required.' });
    }

    const feeNum = Number(manualCourseFee);
    if (!Number.isFinite(feeNum) || feeNum <= 0) {
      return res.status(400).json({ success: false, message: 'Manual course fee must be greater than zero.' });
    }

    if (configuredCourseFee !== null && Number(configuredCourseFee) > 0 && feeNum !== Number(configuredCourseFee)) {
      if (!String(feeModificationReason || '').trim()) {
        return res.status(400).json({
          success: false,
          message: 'A modification reason is required when changing the configured course fee.',
        });
      }
    }

    const existingActive = await EnrollmentFee.findOne({
      student: studentId,
      course: courseId,
      status: 'ACTIVE',
    }).lean();
    if (existingActive) {
      return res.status(409).json({
        success: false,
        message: 'Student already has an active enrollment for this course.',
      });
    }

    const enrollmentCode = `ENR-${new Date().getFullYear()}-${String(Math.floor(10000 + Math.random() * 90000))}`;
    const hasBatch = Boolean(batchId);
    const admissionStatus = hasBatch ? 'ENROLLED' : 'WAITING_FOR_BATCH';

    const feeModificationHistory =
      configuredCourseFee !== null && Number(configuredCourseFee) > 0 && feeNum !== Number(configuredCourseFee)
        ? [
            {
              previousFee: Number(configuredCourseFee),
              revisedFee: feeNum,
              difference: feeNum - Number(configuredCourseFee),
              reason: String(feeModificationReason).trim(),
              modifiedBy: req.user.id,
              modifiedAt: new Date(),
            },
          ]
        : [];

    const enrollmentFee = await EnrollmentFee.create({
      enrollmentCode,
      student: studentId,
      otrProfile: otrProfileId || null,
      course: courseId,
      batch: hasBatch ? batchId : null,
      baseCourseFee: feeNum,
      promoDiscountPercent: 0,
      promoDiscountAmount: 0,
      netCourseFee: feeNum,
      status: 'ACTIVE',
      admissionStatus,
      admissionRemarks: String(admissionRemarks || '').trim(),
      assignedBy: req.user.id,
      createdBy: req.user.id,
      feeModificationHistory,
      batchHistory: hasBatch
        ? [{ batch: batchId, assignedBy: req.user.id, assignedAt: new Date(), remarks: 'Assigned during admission' }]
        : [],
    });

    let ledgerEntry = null;
    if (initialPayment && Number(initialPayment.amount) > 0) {
      const mode = String(initialPayment.paymentMode || '').toUpperCase();
      if (!['CASH', 'UPI', 'BANK_TRANSFER'].includes(mode)) {
        return res.status(400).json({
          success: false,
          message: 'Payment mode must be CASH, UPI, or BANK_TRANSFER.',
        });
      }
      const payAmt = Number(initialPayment.amount);
      if (payAmt > feeNum) {
        return res.status(400).json({
          success: false,
          message: 'Initial payment cannot exceed the course fee.',
        });
      }
      ledgerEntry = await FeeLedger.create({
        enrollmentFee: enrollmentFee._id,
        student: studentId,
        type: 'PAYMENT',
        amount: payAmt,
        paymentMode: mode,
        transactionReference: String(initialPayment.transactionReference || '').trim(),
        remarks: String(initialPayment.remarks || 'Initial admission payment').trim(),
        status: 'VERIFIED',
        collectedBy: req.user.id,
        verifiedBy: req.user.id,
        verifiedAt: new Date(),
        receiptNumber: `BLA-REC-${String(Math.floor(100000 + Math.random() * 900000))}`,
      });
    }

    return res.status(201).json({
      success: true,
      message: hasBatch ? 'Student enrolled in course & batch successfully.' : 'Course admission recorded (WAITING_FOR_BATCH).',
      enrollmentFee,
      ledgerEntry,
    });
  } catch (err) {
    return next(err);
  }
}

export async function assignBatchToAdmission(req, res, next) {
  try {
    const { batchId, remarks = '' } = req.body || {};
    if (!batchId) {
      return res.status(400).json({ success: false, message: 'batchId is required.' });
    }
    const enrollmentFee = await EnrollmentFee.findById(req.params.id);
    if (!enrollmentFee) {
      return res.status(404).json({ success: false, message: 'Enrollment not found.' });
    }
    enrollmentFee.batch = batchId;
    enrollmentFee.admissionStatus = 'ENROLLED';
    enrollmentFee.batchHistory.push({
      batch: batchId,
      assignedBy: req.user.id,
      assignedAt: new Date(),
      remarks: String(remarks || 'Batch assigned').trim(),
    });
    await enrollmentFee.save();
    return res.status(200).json({
      success: true,
      message: 'Batch assigned successfully.',
      enrollmentFee,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getEnrollmentStatement(req, res, next) {
  try {
    const enrollmentFee = await EnrollmentFee.findById(req.params.id)
      .populate('student', 'name email phone')
      .populate('otrProfile', 'otrNumber registrationFeeAmount registrationFeeStatus')
      .populate('course', 'title code')
      .populate('batch', 'name code')
      .lean();

    if (!enrollmentFee) {
      return res.status(404).json({ success: false, message: 'Enrollment not found.' });
    }
    if (req.user.roleName === 'STUDENT' && String(enrollmentFee.student?._id || enrollmentFee.student) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const [ledger, installments] = await Promise.all([
      FeeLedger.find({ enrollmentFee: enrollmentFee._id }).sort({ createdAt: 1 }).lean(),
      FeeInstallment.find({ enrollmentFee: enrollmentFee._id }).sort({ installmentNumber: 1 }).lean(),
    ]);

    const verifiedPayments = ledger
      .filter((l) => l.type === 'PAYMENT' && l.status === 'VERIFIED')
      .reduce((sum, l) => sum + Number(l.amount || 0), 0);
    const approvedDiscounts = ledger
      .filter((l) => l.type === 'DISCOUNT' && l.status === 'APPROVED')
      .reduce((sum, l) => sum + Number(l.amount || 0), 0);
    const finalCourseFee = Math.max(0, Number(enrollmentFee.netCourseFee || 0) - approvedDiscounts);
    const outstandingBalance = Math.max(0, finalCourseFee - verifiedPayments);

    return res.status(200).json({
      success: true,
      statement: {
        enrollmentFee,
        registrationFee: {
          amount: Number(enrollmentFee.otrProfile?.registrationFeeAmount || 500),
          status: enrollmentFee.otrProfile?.registrationFeeStatus || 'PENDING',
        },
        courseFeeSummary: {
          baseCourseFee: Number(enrollmentFee.baseCourseFee || 0),
          approvedDiscounts,
          finalCourseFee,
          totalVerifiedPayments: verifiedPayments,
          outstandingBalance,
        },
        installments,
        ledger,
      },
    });
  } catch (err) {
    return next(err);
  }
}


export async function listOneTimeOffers(req, res, next) {
  try {
    const isStudent = req.user.roleName === 'STUDENT';
    const now = new Date();
    const filter = isStudent
      ? { isActive: true, startDate: { $lte: now }, expiryDate: { $gte: now } }
      : {};
    const offers = await OneTimeOffer.find(filter)
      .populate('applicableCourses', 'title code')
      .sort({ createdAt: -1 })
      .lean();
    return res.status(200).json({ success: true, offers });
  } catch (err) {
    return next(err);
  }
}

export async function createOneTimeOffer(req, res, next) {
  try {
    const {
      name,
      description = '',
      applicableCourses = [],
      offerType = 'FLAT',
      discountValue,
      minPayableAmount = 0,
      startDate,
      expiryDate,
      maxUsage = 0,
      allowStackingWithDiscount = false,
    } = req.body || {};

    if (!name || !expiryDate || Number(discountValue) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Offer name, positive discount value, and expiryDate are required.',
      });
    }
    if (offerType === 'PERCENTAGE' && Number(discountValue) > 100) {
      return res.status(400).json({ success: false, message: 'Percentage discount cannot exceed 100%.' });
    }

    const offer = await OneTimeOffer.create({
      name: String(name).trim(),
      description: String(description || '').trim(),
      applicableCourses: Array.isArray(applicableCourses) ? applicableCourses : [],
      offerType: offerType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FLAT',
      discountValue: Number(discountValue),
      minPayableAmount: Number(minPayableAmount || 0),
      startDate: startDate ? new Date(startDate) : new Date(),
      expiryDate: new Date(expiryDate),
      isActive: true,
      maxUsage: Number(maxUsage || 0),
      allowStackingWithDiscount: Boolean(allowStackingWithDiscount),
      createdBy: req.user.id,
    });

    return res.status(201).json({ success: true, message: 'One-Time Payment Offer created.', offer });
  } catch (err) {
    return next(err);
  }
}

export async function toggleOneTimeOffer(req, res, next) {
  try {
    const offer = await OneTimeOffer.findById(req.params.id);
    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found.' });
    }
    offer.isActive = !offer.isActive;
    await offer.save();
    return res.status(200).json({
      success: true,
      message: `Offer ${offer.isActive ? 'activated' : 'deactivated'}.`,
      offer,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getEligibleOneTimeOffer(req, res, next) {
  try {
    const enrollmentFee = await EnrollmentFee.findById(req.params.id).lean();
    if (!enrollmentFee) {
      return res.status(404).json({ success: false, message: 'Enrollment not found.' });
    }
    if (req.user.roleName === 'STUDENT' && String(enrollmentFee.student) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const ledger = await FeeLedger.find({ enrollmentFee: enrollmentFee._id }).lean();
    const verifiedPayments = ledger
      .filter((l) => l.type === 'PAYMENT' && l.status === 'VERIFIED')
      .reduce((sum, l) => sum + Number(l.amount || 0), 0);
    const approvedDiscounts = ledger
      .filter((l) => l.type === 'DISCOUNT' && l.status === 'APPROVED')
      .reduce((sum, l) => sum + Number(l.amount || 0), 0);

    const regularPayable = Math.max(0, Number(enrollmentFee.netCourseFee || 0) - approvedDiscounts);
    const outstanding = Math.max(0, regularPayable - verifiedPayments);

    // No offer on already-paid or partially-paid enrollments
    if (outstanding <= 0 || verifiedPayments > 0) {
      return res.status(200).json({ success: true, eligibleOffer: null, regularPayable, outstanding });
    }

    const now = new Date();
    const offers = await OneTimeOffer.find({
      isActive: true,
      startDate: { $lte: now },
      expiryDate: { $gte: now },
    }).lean();

    let bestOffer = null;
    let bestSavings = 0;

    for (const offer of offers) {
      if (offer.maxUsage > 0 && offer.usedCount >= offer.maxUsage) continue;
      if (
        Array.isArray(offer.applicableCourses) &&
        offer.applicableCourses.length > 0 &&
        !offer.applicableCourses.some((cid) => String(cid) === String(enrollmentFee.course))
      ) {
        continue;
      }
      if (!offer.allowStackingWithDiscount && approvedDiscounts > 0) continue;
      if (regularPayable < Number(offer.minPayableAmount || 0)) continue;

      const savings =
        offer.offerType === 'PERCENTAGE'
          ? Math.round((regularPayable * Number(offer.discountValue)) / 100)
          : Math.min(regularPayable, Number(offer.discountValue));

      if (savings > bestSavings) {
        bestSavings = savings;
        bestOffer = offer;
      }
    }

    return res.status(200).json({
      success: true,
      regularPayable,
      outstanding,
      eligibleOffer: bestOffer
        ? {
            _id: bestOffer._id,
            name: bestOffer.name,
            description: bestOffer.description,
            offerType: bestOffer.offerType,
            discountValue: bestOffer.discountValue,
            savings: bestSavings,
            finalOneTimePayable: Math.max(0, regularPayable - bestSavings),
            expiryDate: bestOffer.expiryDate,
          }
        : null,
    });
  } catch (err) {
    return next(err);
  }
}


export async function updateOtrRegistrationFee(req, res, next) {
  try {
    const { newFee, reason } = req.body || {};
    const feeNum = Number(newFee);
    if (!Number.isFinite(feeNum) || feeNum < 0) {
      return res.status(400).json({ success: false, message: 'Registration fee must be a valid non-negative number.' });
    }
    if (!String(reason || '').trim()) {
      return res.status(400).json({ success: false, message: 'A reason/remark is mandatory when changing the registration fee.' });
    }

    const otr = await OTRProfile.findById(req.params.id);
    if (!otr) {
      return res.status(404).json({ success: false, message: 'OTR profile not found.' });
    }

    const previousFee = Number(otr.registrationFeeAmount ?? DEFAULT_REGISTRATION_FEE);
    if (otr.registrationFeeStatus === 'PAID' && feeNum < previousFee) {
      return res.status(400).json({
        success: false,
        message: 'Registration fee is already PAID. Use authorized refund/adjustment to reduce it.',
      });
    }

    otr.registrationFeeHistory = otr.registrationFeeHistory || [];
    otr.registrationFeeHistory.push({
      previousFee,
      newFee: feeNum,
      reason: String(reason).trim(),
      changedBy: req.user.id,
      changedAt: new Date(),
    });
    otr.registrationFeeAmount = feeNum;
    await otr.save();

    await logAudit({
      req,
      actor: req.user.id,
      actorEmail: req.user.email,
      role: req.user.roleName,
      action: 'OTR_REGISTRATION_FEE_UPDATED',
      targetCollection: 'otr_profiles',
      targetId: otr._id,
      metadata: { previousFee, newFee: feeNum, reason: String(reason).trim() },
    });

    return res.status(200).json({
      success: true,
      message: `Registration fee updated from ₹${previousFee} to ₹${feeNum}.`,
      otrProfile: otr,
    });
  } catch (err) {
    return next(err);
  }
}
