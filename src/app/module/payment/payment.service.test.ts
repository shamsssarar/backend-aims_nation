import { describe, it, expect, beforeEach, jest } from '@jest/globals';
// @ts-expect-error sslcommerz-lts does not provide TypeScript declarations.
import SSLCommerzPayment from 'sslcommerz-lts';
import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import { PaymentServices } from './payment.service.js';

type AnyFn = (...args: any[]) => any;
type MockFn = jest.Mock<AnyFn>;

// ---------------------------------------------------------------------------
// Module mocks (hoisted above the imports by ts-jest)
// ---------------------------------------------------------------------------

// Avoid dotenv + the NODE_ENV guard in the real env loader.
jest.mock('../../config/env.js', () => ({
  envVars: {
    BACKEND_URL: 'http://localhost:5000',
    FRONTEND_URL: 'http://localhost:3000',
    sslCommerz: {
      SSLCOMMERZ_STORE_ID: 'test_store',
      SSLCOMMERZ_STORE_PASS: 'test_pass',
      SSLCOMMERZ_IS_LIVE: false,
    },
  },
}));

// In-memory Prisma double. The real client (and any DB connection) is never loaded.
// `$transaction` runs the callback with the same double, so `tx.*` calls are observable too.
jest.mock('../../lib/prisma.js', () => {
  const client: any = {
    student: { findUnique: jest.fn() },
    course: { findFirst: jest.fn() },
    enrollment: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    invoice: { create: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  return { prisma: client };
});

// SSLCommerz double: `new SSLCommerzPayment(...)` always returns the same instance,
// exposed as `__instance` so tests can script `validate` / `init`.
jest.mock('sslcommerz-lts', () => {
  const instance = { init: jest.fn(), validate: jest.fn() };
  const ctor: any = jest.fn(() => instance);
  ctor.__instance = instance;
  return ctor;
});

// ---------------------------------------------------------------------------
// Typed handles to the doubles
// ---------------------------------------------------------------------------

const db = prisma as unknown as {
  student: { findUnique: MockFn };
  course: { findFirst: MockFn };
  enrollment: { findFirst: MockFn; findUnique: MockFn; create: MockFn; update: MockFn };
  invoice: { create: MockFn; findUnique: MockFn; updateMany: MockFn };
  $transaction: MockFn;
};

const sslcz = (SSLCommerzPayment as unknown as { __instance: { init: MockFn; validate: MockFn } })
  .__instance;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const TRAN_ID = 'AIMS_0123456789abcdef0123456789abcdef';

const pendingInvoice = {
  id: 'inv_1',
  transactionId: TRAN_ID,
  amount: 5000,
  status: 'PENDING',
  studentId: 'student_1',
  courseId: 'course_1',
};

const validGatewayResponse = {
  status: 'VALID',
  tran_id: TRAN_ID,
  amount: '5000.00',
  currency_type: 'BDT',
  card_type: 'BKASH-BKash',
};

beforeEach(() => {
  // clearMocks only clears call history; reset scripted return values so tests stay isolated.
  [
    db.student.findUnique,
    db.course.findFirst,
    db.enrollment.findFirst,
    db.enrollment.findUnique,
    db.enrollment.create,
    db.enrollment.update,
    db.invoice.create,
    db.invoice.findUnique,
    db.invoice.updateMany,
    db.$transaction,
    sslcz.init,
    sslcz.validate,
  ].forEach((fn) => fn.mockReset());

  db.$transaction.mockImplementation(async (cb: AnyFn) => cb(db));
});

// ---------------------------------------------------------------------------
// 1. Init validation
// ---------------------------------------------------------------------------

describe('PaymentServices.initPayment', () => {
  it('rejects with 404 when the course is soft-deleted (deletedAt is not null)', async () => {
    db.student.findUnique.mockResolvedValue({
      id: 'student_1',
      contactNo: null,
      user: { name: 'Test Student', email: 'student@example.com' },
    });
    // The service filters with `deletedAt: null`, so a soft-deleted course is simply not found.
    db.course.findFirst.mockResolvedValue(null);

    const result = PaymentServices.initPayment('user_1', 'course_deleted');

    await expect(result).rejects.toBeInstanceOf(AppError);
    await expect(result).rejects.toMatchObject({ statusCode: 404, message: 'Course not found' });

    // The query itself must exclude soft-deleted rows.
    expect(db.course.findFirst).toHaveBeenCalledWith({
      where: { id: 'course_deleted', deletedAt: null },
    });

    // Nothing may be created or sent to the gateway.
    expect(db.invoice.create).not.toHaveBeenCalled();
    expect(sslcz.init).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 2. Verification guard
// ---------------------------------------------------------------------------

describe('PaymentServices.verifyAndCompletePayment - verification guard', () => {
  beforeEach(() => {
    db.invoice.findUnique.mockResolvedValue(pendingInvoice);
  });

  it.each<[string, Record<string, unknown>]>([
    ['an invalid status', { status: 'INVALID_TRANSACTION' }],
    ['a failed status', { status: 'FAILED' }],
    ['a mismatched tran_id', { tran_id: 'AIMS_someone_elses_transaction' }],
    ['a mismatched amount', { amount: '4999.00' }],
    ['a non-BDT currency', { currency_type: 'USD' }],
  ])('rejects with 400 when sslcz.validate returns %s', async (_label, override) => {
    sslcz.validate.mockResolvedValue({ ...validGatewayResponse, ...override });

    const result = PaymentServices.verifyAndCompletePayment(TRAN_ID, 'val_123');

    await expect(result).rejects.toBeInstanceOf(AppError);
    await expect(result).rejects.toMatchObject({
      statusCode: 400,
      message: 'SSLCommerz payment validation failed',
    });

    expect(sslcz.validate).toHaveBeenCalledWith({ val_id: 'val_123' });
    // No state change on a failed verification.
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.invoice.updateMany).not.toHaveBeenCalled();
    expect(db.enrollment.create).not.toHaveBeenCalled();
  });

  it('rejects with 400 and never calls the gateway when val_id is missing', async () => {
    await expect(PaymentServices.verifyAndCompletePayment(TRAN_ID)).rejects.toMatchObject({
      statusCode: 400,
    });

    expect(sslcz.validate).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('control: marks PAID and enrolls the student when the gateway response is fully valid', async () => {
    sslcz.validate.mockResolvedValue(validGatewayResponse);
    db.invoice.updateMany.mockResolvedValue({ count: 1 });
    db.enrollment.findUnique.mockResolvedValue(null);
    db.enrollment.create.mockResolvedValue({ id: 'enr_1' });

    const result = await PaymentServices.verifyAndCompletePayment(TRAN_ID, 'val_123');

    expect(result).toEqual({ status: 'PAID', alreadyProcessed: false });
    expect(db.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'inv_1', status: 'PENDING' } })
    );
    expect(db.enrollment.create).toHaveBeenCalledTimes(1);
    expect(db.enrollment.create).toHaveBeenCalledWith({
      data: { studentId: 'student_1', courseId: 'course_1', status: 'ACTIVE' },
    });
  });
});

// ---------------------------------------------------------------------------
// 3. Idempotency
// ---------------------------------------------------------------------------

describe('PaymentServices.verifyAndCompletePayment - idempotency', () => {
  it('returns cleanly for an already PAID invoice without validating or enrolling again', async () => {
    db.invoice.findUnique.mockResolvedValue({ ...pendingInvoice, status: 'PAID' });

    const result = await PaymentServices.verifyAndCompletePayment(TRAN_ID, 'val_123');

    expect(result).toEqual({ status: 'PAID', alreadyProcessed: true });
    expect(sslcz.validate).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.invoice.updateMany).not.toHaveBeenCalled();
    expect(db.enrollment.create).not.toHaveBeenCalled();
  });

  it('creates exactly one enrollment when the same callback is delivered twice', async () => {
    sslcz.validate.mockResolvedValue(validGatewayResponse);
    db.invoice.updateMany.mockResolvedValue({ count: 1 });
    db.enrollment.findUnique.mockResolvedValue(null);
    db.enrollment.create.mockResolvedValue({ id: 'enr_1' });

    // 1st delivery: invoice is PENDING -> processed.
    db.invoice.findUnique.mockResolvedValueOnce(pendingInvoice);
    const first = await PaymentServices.verifyAndCompletePayment(TRAN_ID, 'val_123');

    // 2nd delivery (e.g. IPN after the browser redirect): invoice is now PAID.
    db.invoice.findUnique.mockResolvedValueOnce({ ...pendingInvoice, status: 'PAID' });
    const second = await PaymentServices.verifyAndCompletePayment(TRAN_ID, 'val_123');

    expect(first).toEqual({ status: 'PAID', alreadyProcessed: false });
    expect(second).toEqual({ status: 'PAID', alreadyProcessed: true });
    expect(db.enrollment.create).toHaveBeenCalledTimes(1);
  });

  it('does not enroll when a concurrent callback wins the PENDING -> PAID race (updateMany count 0)', async () => {
    db.invoice.findUnique.mockResolvedValue(pendingInvoice);
    sslcz.validate.mockResolvedValue(validGatewayResponse);
    db.invoice.updateMany.mockResolvedValue({ count: 0 });

    const result = await PaymentServices.verifyAndCompletePayment(TRAN_ID, 'val_123');

    expect(result).toEqual({ status: 'PAID', alreadyProcessed: true });
    expect(db.enrollment.findUnique).not.toHaveBeenCalled();
    expect(db.enrollment.create).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 4. Downgrade protection
// ---------------------------------------------------------------------------

describe('PaymentServices.markPaymentFailedOrCancelled - downgrade protection', () => {
  it.each<['FAILED' | 'CANCELLED']>([['FAILED'], ['CANCELLED']])(
    'refuses to overwrite a PAID invoice with %s',
    async (targetStatus) => {
      db.invoice.findUnique.mockResolvedValue({ ...pendingInvoice, status: 'PAID' });

      const result = PaymentServices.markPaymentFailedOrCancelled(TRAN_ID, targetStatus);

      await expect(result).rejects.toBeInstanceOf(AppError);
      await expect(result).rejects.toMatchObject({
        statusCode: 400,
        message: `Cannot mark invoice as ${targetStatus} from PAID state`,
      });

      expect(db.invoice.updateMany).not.toHaveBeenCalled();
    }
  );

  it('control: moves a PENDING invoice to FAILED, guarded by status = PENDING', async () => {
    db.invoice.findUnique.mockResolvedValue(pendingInvoice);
    db.invoice.updateMany.mockResolvedValue({ count: 1 });

    const result = await PaymentServices.markPaymentFailedOrCancelled(TRAN_ID, 'FAILED');

    expect(result).toEqual({ status: 'FAILED', alreadyProcessed: false });
    expect(db.invoice.updateMany).toHaveBeenCalledWith({
      where: { id: 'inv_1', status: 'PENDING' },
      data: { status: 'FAILED' },
    });
  });
});
