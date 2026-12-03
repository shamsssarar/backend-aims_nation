import express from 'express';
import { PaymentControllers } from './payment.controller.js';
import checkAuth from '../../middleware/checkAuth.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import { PaymentValidations } from './payment.validation.js';
import { auth } from '../../lib/auth.js';

const router = express.Router();
const sslCommerzFormParser = express.urlencoded({ extended: false });

// 1. STUDENT requests to buy a course
router.post(
  '/buy',
  checkAuth(['STUDENT']),
  validateRequest(PaymentValidations.createPaymentSchema),
  PaymentControllers.createPayment
);

// 2. STUDENT views their own billing history
router.get('/my-payments', checkAuth(['STUDENT']), PaymentControllers.getMyPayments);

// 3. ADMIN views all pending/paid payments
router.get('/', checkAuth(['ADMIN']), PaymentControllers.getAllPayments);

// 4. ADMIN approves payment (The Magic Button)
router.patch('/:id/confirm', checkAuth(['ADMIN']), PaymentControllers.confirmPayment);

router.post(
  '/init',
  checkAuth(['STUDENT']),
  validateRequest(PaymentValidations.initPaymentSchema),
  PaymentControllers.initPayment
);

router.post('/success/:tranId', sslCommerzFormParser, PaymentControllers.paymentSuccess);
router.post('/fail/:tranId', sslCommerzFormParser, PaymentControllers.paymentFail);
router.post('/cancel/:tranId', sslCommerzFormParser, PaymentControllers.paymentCancel);
router.post('/ipn', sslCommerzFormParser, PaymentControllers.paymentIPN);

export const PaymentRoutes = router;
