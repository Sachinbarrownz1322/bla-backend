import { Router } from 'express';
import {
  getFeeQuote,
  recordFeePayment,
  getStudentFeeHistory,
  decideRefundOrCancellation,
  requestDiscount,
  decideDiscount,
  listDiscountRequests,
  createInstallmentSchedule,
  rescheduleInstallment,
  getFinancialOverview,
  listRefundRequests,
  listEnrollmentFees,
  getEnrollmentFinancialSummary,
  createEnrollmentRazorpayOrder,
  verifyEnrollmentRazorpayPayment,
  createRegistrationRazorpayOrder,
  verifyRegistrationRazorpayPayment,
  getRegistrationPayments,
  cancelEnrollmentFee,
  restoreEnrollmentFee,
  updateEnrollmentFeeStatus,
  getAdminPaymentHistory,
  sendInstallmentReminder,
  verifyEnrollmentRazorpayWebhook,
  getFeeReceipt,
  listOtrStudentsForAdmission,
  createAdmissionEnrollment,
  assignBatchToAdmission,
  getEnrollmentStatement,
  listOneTimeOffers,
  createOneTimeOffer,
  toggleOneTimeOffer,
  getEligibleOneTimeOffer,
  updateOtrRegistrationFee,
} from '../controllers/feeController.js';
import { authenticate } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/rbac.js';

const router = Router();
router.post('/payments/razorpay/webhook', verifyEnrollmentRazorpayWebhook);
router.use(authenticate);

router.get('/quote', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'STUDENT'), getFeeQuote);
router.post('/record', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), recordFeePayment);
router.post('/:ledgerId/refund-decision', authorizeRoles('SUPER_ADMIN', 'ADMIN'), decideRefundOrCancellation);
router.get('/discounts', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), listDiscountRequests);
router.post('/discounts/request', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), requestDiscount);
router.post('/discounts/:ledgerId/decide', authorizeRoles('SUPER_ADMIN', 'ADMIN'), decideDiscount);
router.get('/overview', authorizeRoles('SUPER_ADMIN', 'ADMIN'), getFinancialOverview);
router.get('/registration-payments', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), getRegistrationPayments);
router.post('/:enrollmentFeeId/cancel', authorizeRoles('SUPER_ADMIN', 'ADMIN'), cancelEnrollmentFee);
router.post('/:enrollmentFeeId/restore', authorizeRoles('SUPER_ADMIN', 'ADMIN'), restoreEnrollmentFee);
router.patch('/:enrollmentFeeId/status', authorizeRoles('SUPER_ADMIN', 'ADMIN'), updateEnrollmentFeeStatus);
router.get('/history', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), getAdminPaymentHistory);
router.post('/installments/:installmentId/remind', authorizeRoles('SUPER_ADMIN', 'ADMIN'), sendInstallmentReminder);
router.get('/refunds', authorizeRoles('SUPER_ADMIN', 'ADMIN'), listRefundRequests);
router.get('/enrollments', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'STUDENT'), listEnrollmentFees);
router.get('/enrollments/:id/summary', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'STUDENT'), getEnrollmentFinancialSummary);
router.post('/enrollments/:id/installments', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), createInstallmentSchedule);
router.patch('/installments/:installmentId/reschedule', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), rescheduleInstallment);
router.post('/payments/razorpay/order', authorizeRoles('STUDENT'), createEnrollmentRazorpayOrder);
router.post('/payments/razorpay/verify', authorizeRoles('STUDENT'), verifyEnrollmentRazorpayPayment);
router.post('/registration/razorpay/order', authorizeRoles('STUDENT'), createRegistrationRazorpayOrder);
router.post('/registration/razorpay/verify', authorizeRoles('STUDENT'), verifyRegistrationRazorpayPayment);
router.get('/receipt/:ledgerId', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'TRAINER', 'STUDENT'), getFeeReceipt);
router.get('/me', authorizeRoles('STUDENT', 'ADMIN', 'SUPER_ADMIN'), getStudentFeeHistory);
router.get('/otr-students', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), listOtrStudentsForAdmission);
router.patch('/otr-students/:id/registration-fee', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), updateOtrRegistrationFee);
router.post('/admissions', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), createAdmissionEnrollment);
router.patch('/admissions/:id/assign-batch', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), assignBatchToAdmission);
router.get('/enrollments/:id/statement', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'STUDENT'), getEnrollmentStatement);
router.get('/enrollments/:id/eligible-offer', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'STUDENT'), getEligibleOneTimeOffer);
router.get('/offers', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR', 'STUDENT'), listOneTimeOffers);
router.post('/offers', authorizeRoles('SUPER_ADMIN', 'ADMIN'), createOneTimeOffer);
router.patch('/offers/:id/toggle', authorizeRoles('SUPER_ADMIN', 'ADMIN'), toggleOneTimeOffer);
router.get('/student/:studentId', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'HR'), getStudentFeeHistory);

export default router;
