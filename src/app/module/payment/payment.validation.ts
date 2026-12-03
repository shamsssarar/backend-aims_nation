import { z } from 'zod';

const createPaymentSchema = z.object({
  courseId: z.string('Coures Id is required'),
  transactionId: z.string('Transaction ID is required'),
  paymentMethod: z.string('Payment method is required').optional(),
});

const initPaymentSchema = z.object({
  courseId: z.string('Course ID is required').min(1, 'Course ID is required'),
});

export const PaymentValidations = { createPaymentSchema, initPaymentSchema };
