import { Request, Response } from 'express';
import { catchAsync } from '../../shared/catchAsync.js';
import { sendResponse } from '../../shared/sendRespose.js';
import { PaymentServices } from './payment.service.js';
import { envVars } from '../../config/env.js';

const createPayment = catchAsync(async (req: Request, res: Response) => {
  const studentId = req.user?.id as string;
  const { courseId, paymentMethod, transactionId } = req.body;

  const result = await PaymentServices.createPendingPayment(
    studentId,
    courseId,
    paymentMethod,
    transactionId
  );

  sendResponse(res, {
    httpStatusCode: 201,
    success: true,
    message: 'Purchase request submitted. Waiting for admin approval.',
    data: result,
  });
});

const confirmPayment = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params; // The invoice ID
  const result = await PaymentServices.confirmPaymentAndEnroll(id as string);

  sendResponse(res, {
    httpStatusCode: 200,
    success: true,
    message: 'Payment confirmed and student successfully enrolled!',
    data: result,
  });
});

const getMyPayments = catchAsync(async (req: Request, res: Response) => {
  const studentId = req.user?.id as string;
  const result = await PaymentServices.getMyPayments(studentId);

  sendResponse(res, {
    httpStatusCode: 200,
    success: true,
    message: 'Your invoices retrieved successfully',
    data: result,
  });
});

const getAllPayments = catchAsync(async (req: Request, res: Response) => {
  const result = await PaymentServices.getAllPayments();

  sendResponse(res, {
    httpStatusCode: 200,
    success: true,
    message: 'All system invoices retrieved successfully',
    data: result,
  });
});

const initPayment = catchAsync(async (req: Request, res: Response) => {
  // Assuming your auth middleware attaches the user to req.user
  // If you pass it via the body from the frontend, use req.body.studentId instead
  const authUserId = req.user.id;
  const { courseId } = req.body;

  const result = await PaymentServices.initPayment(authUserId, courseId);

  res.status(200).json({
    success: true,
    message: 'Payment initialized successfully',
    data: result, // This contains the GatewayPageURL
  });
});

const paymentSuccess = catchAsync(async (req: Request, res: Response) => {
  const { tranId } = req.params as { tranId: string };
  const valId = (req.body?.val_id || req.query?.val_id) as string | undefined;

  await PaymentServices.verifyAndCompletePayment(tranId, valId);

  res.redirect(`${envVars.FRONTEND_URL}/payments/success?transactionId=${tranId}`);
});

const paymentIPN = catchAsync(async (req: Request, res: Response) => {
  const tranId = req.body?.tran_id as string;
  const valId = req.body?.val_id as string | undefined;

  const result = await PaymentServices.verifyAndCompletePayment(tranId, valId);

  sendResponse(res, {
    httpStatusCode: 200,
    success: true,
    message: 'IPN processed successfully',
    data: result,
  });
});

const paymentFail = catchAsync(async (req: Request, res: Response) => {
  const { tranId } = req.params as { tranId: string };

  await PaymentServices.markPaymentFailedOrCancelled(tranId, 'FAILED');

  res.redirect(`${envVars.FRONTEND_URL}/payments/fail?transactionId=${tranId}`);
});

const paymentCancel = catchAsync(async (req: Request, res: Response) => {
  const { tranId } = req.params as { tranId: string };

  await PaymentServices.markPaymentFailedOrCancelled(tranId, 'CANCELLED');

  res.redirect(`${envVars.FRONTEND_URL}/payments/cancel`);
});

export const PaymentControllers = {
  createPayment,
  confirmPayment,
  getMyPayments,
  getAllPayments,
  initPayment,
  paymentSuccess,
  paymentIPN,
  paymentFail,
  paymentCancel,
};
