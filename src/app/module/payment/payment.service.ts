import { randomBytes } from 'crypto';
import { envVars } from '../../config/env.js';
import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import SSLCommerzPayment from 'sslcommerz-lts';
import { assertCourseHasCapacity } from '../../utils/assertCourseCapacity.js';

// 1. Student requests to join a course
// Notice I renamed the parameter to authUserId to make it obvious!
const createPendingPayment = async (
  authUserId: string,
  courseId: string,
  paymentMethod: string,
  transactionId: string
) => {
  // 👉 1. THE FIX: Find the actual Student Profile using the Auth User ID
  const studentProfile = await prisma.student.findUnique({
    where: { userId: authUserId },
  });

  if (!studentProfile) {
    throw new AppError(403, 'Student profile not found. Please complete your profile setup.');
  }

  const actualStudentId = studentProfile.id; // We use THIS for the rest of the function

  // 2. Check if they are already enrolled
  const existingEnrollment = await prisma.enrollment.findUnique({
    where: { studentId_courseId: { studentId: actualStudentId, courseId } },
  });
  if (existingEnrollment) throw new AppError(400, 'You are already enrolled in this course.');

  // 3. Check if they already have a pending invoice for this
  const existingPayment = await prisma.invoice.findFirst({
    where: { studentId: actualStudentId, courseId, status: 'PENDING' },
  });
  if (existingPayment)
    throw new AppError(400, 'You already have a pending request for this course.');

  // 4. Get the real course fee from the database & verify remaining capacity
  const course = await prisma.course.findFirst({ where: { id: courseId, deletedAt: null } });
  if (!course) throw new AppError(404, 'Course not found.');

  await assertCourseHasCapacity(prisma, course.id);

  // 5. Create the PENDING invoice using the correct Profile ID
  const result = await prisma.invoice.create({
    data: {
      studentId: actualStudentId, // 👉 Mapped to the correct table!
      courseId,
      amount: course.courseFee,
      status: 'PENDING',
      transactionId,
      paymentMethod,
    },
  });
  return result;
};
// 2. Admin confirms payment & auto-enrolls (THE TRANSACTION)
const confirmPaymentAndEnroll = async (paymentId: string) => {
  // A transaction ensures both actions succeed, or neither do.
  return await prisma.$transaction(async (tx) => {
    // A. Find the invoice and enforce PENDING -> PAID transition only
    const payment = await tx.invoice.findUnique({ where: { id: paymentId } });
    if (!payment) throw new AppError(404, 'Invoice not found');
    if (payment.status !== 'PENDING') {
      throw new AppError(400, `Cannot confirm invoice in ${payment.status} state.`);
    }

    // B. Atomic conditional update: only PENDING -> PAID succeeds
    const updated = await tx.invoice.updateMany({
      where: { id: paymentId, status: 'PENDING' },
      data: { status: 'PAID', paymentDate: new Date() },
    });

    if (updated.count === 0) {
      throw new AppError(409, 'Invoice was already processed.');
    }

    // C. Check existing enrollment & enforce capacity if occupying a new active seat
    const existingEnrollment = await tx.enrollment.findUnique({
      where: {
        studentId_courseId: {
          studentId: payment.studentId,
          courseId: payment.courseId,
        },
      },
    });

    if (!existingEnrollment || existingEnrollment.status !== 'ACTIVE') {
      await assertCourseHasCapacity(tx, payment.courseId, { lockRow: true });
    }

    if (!existingEnrollment) {
      await tx.enrollment.create({
        data: {
          studentId: payment.studentId,
          courseId: payment.courseId,
          status: 'ACTIVE',
        },
      });
    } else if (existingEnrollment.status !== 'ACTIVE') {
      await tx.enrollment.update({
        where: { id: existingEnrollment.id },
        data: { status: 'ACTIVE' },
      });
    }

    return await tx.invoice.findUnique({ where: { id: paymentId } });
  });
};

// 3. For the Student Dashboard
// Inside payment.service.ts
const getMyPayments = async (authUserId: string) => {
  // 1. Find the actual Student Profile first!
  const studentProfile = await prisma.student.findUnique({
    where: { userId: authUserId },
  });

  if (!studentProfile) return []; // If no profile, they have no payments

  // 2. Search using the Student Profile ID!
  return await prisma.invoice.findMany({
    where: { studentId: studentProfile.id },
    include: { course: { select: { title: true } } },

    orderBy: { createdAt: 'desc' },
  });
};

// 4. For the Admin Dashboard
const getAllPayments = async () => {
  return await prisma.invoice.findMany({
    include: {
      student: {
        select: {
          id: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
      },
      course: { select: { title: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
};

const store_id = envVars.sslCommerz.SSLCOMMERZ_STORE_ID;
const store_passwd = envVars.sslCommerz.SSLCOMMERZ_STORE_PASS;
const is_live = envVars.sslCommerz.SSLCOMMERZ_IS_LIVE ? true : false;

const initPayment = async (authUserId: string, courseId: string) => {
  // 1. Get Student and Course Details
  const student = await prisma.student.findUnique({
    where: { userId: authUserId },
    include: { user: { select: { name: true, email: true } } },
  });
  if (!student) throw new AppError(404, 'Student not found');

  const course = await prisma.course.findFirst({ where: { id: courseId, deletedAt: null } });
  if (!course) throw new AppError(404, 'Course not found');

  const existingEnrollment = await prisma.enrollment.findFirst({
    where: {
      studentId: student.id,
      courseId: courseId,
      status: 'ACTIVE', // Or whatever your active status is in Supabase
    },
  });

  if (existingEnrollment) {
    // Stop the function completely and return an error to the frontend
    throw new AppError(400, 'Student is already enrolled in this course.');
  }

  // Verify the course still has available seats before opening checkout
  await assertCourseHasCapacity(prisma, course.id);

  // 2. Generate an unguessable Transaction ID (128-bit cryptographic random hex)
  const tran_id = `AIMS_${randomBytes(16).toString('hex')}`;

  // 3. Prevent unbounded PENDING invoices & check for pending manual approval
  const invoice = await prisma.$transaction(async (tx) => {
    const pendingManualInvoice = await tx.invoice.findFirst({
      where: {
        studentId: student.id,
        courseId: course.id,
        status: 'PENDING',
        paymentMethod: { not: null },
      },
    });

    if (pendingManualInvoice) {
      throw new AppError(400, 'You already have a pending payment request for this course.');
    }

    // Expire any abandoned SSLCommerz PENDING attempts for this student + course
    await tx.invoice.updateMany({
      where: {
        studentId: student.id,
        courseId: course.id,
        status: 'PENDING',
        paymentMethod: null,
      },
      data: {
        status: 'CANCELLED',
      },
    });

    return await tx.invoice.create({
      data: {
        studentId: student.id,
        courseId: course.id,
        amount: course.courseFee,
        transactionId: tran_id,
        status: 'PENDING',
      },
    });
  });

  // 4. Construct SSLCommerz Payload
  const data = {
    total_amount: course.courseFee,
    currency: 'BDT',
    tran_id: tran_id, // Use the unique ID we just created

    // Callback URLs built from environment config
    success_url: `${envVars.BACKEND_URL}/api/v1/payments/success/${tran_id}`,
    fail_url: `${envVars.BACKEND_URL}/api/v1/payments/fail/${tran_id}`,
    cancel_url: `${envVars.BACKEND_URL}/api/v1/payments/cancel/${tran_id}`,
    ipn_url: `${envVars.BACKEND_URL}/api/v1/payments/ipn`,

    shipping_method: 'No',
    product_name: course.title,
    product_category: 'Education',
    product_profile: 'non-physical-goods',

    cus_name: student.user.name,
    cus_email: student.user.email,
    cus_add1: 'Dhaka',
    cus_city: 'Dhaka',
    cus_postcode: '1000',
    cus_country: 'Bangladesh',
    cus_phone: student.contactNo || '01700000000',
  };

  // 5. Initialize with SSLCommerz; mark invoice FAILED if gateway init fails
  const sslcz = new SSLCommerzPayment(store_id, store_passwd, is_live);

  try {
    const apiResponse = await sslcz.init(data);

    // If successful, SSLCommerz gives us a URL to redirect the user to.
    if (apiResponse?.GatewayPageURL) {
      return { url: apiResponse.GatewayPageURL };
    }
    throw new AppError(500, 'Failed to generate SSLCommerz gateway URL');
  } catch (error) {
    await prisma.invoice.updateMany({
      where: { id: invoice.id, status: 'PENDING' },
      data: { status: 'FAILED' },
    });

    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(500, 'SSLCommerz Initialization Error');
  }
};

const verifyAndCompletePayment = async (tranId: string, valId?: string) => {
  if (!tranId) {
    throw new AppError(400, 'Transaction ID is required');
  }

  const invoice = await prisma.invoice.findUnique({
    where: { transactionId: tranId },
  });

  if (!invoice) {
    throw new AppError(404, 'Invoice not found');
  }

  // Idempotent: if already PAID (e.g., IPN and redirect both fired), return cleanly
  if (invoice.status === 'PAID') {
    return { status: 'PAID', alreadyProcessed: true };
  }

  // Only PENDING invoices can transition to PAID
  if (invoice.status !== 'PENDING') {
    throw new AppError(400, `Cannot complete payment for invoice in ${invoice.status} state`);
  }

  if (!valId) {
    throw new AppError(400, 'Missing SSLCommerz validation ID (val_id)');
  }

  const sslcz = new SSLCommerzPayment(store_id, store_passwd, is_live);
  const validation = await sslcz.validate({ val_id: valId });

  const isValidStatus =
    validation?.status === 'VALID' || validation?.status === 'VALIDATED';
  const matchesTranId = validation?.tran_id === invoice.transactionId;
  const matchesAmount = Math.abs(Number(validation?.amount) - invoice.amount) < 0.01;
  const currency = validation?.currency_type || validation?.currency;
  const matchesCurrency = currency === 'BDT';

  if (!isValidStatus || !matchesTranId || !matchesAmount || !matchesCurrency) {
    throw new AppError(400, 'SSLCommerz payment validation failed');
  }

  return await prisma.$transaction(async (tx) => {
    // Atomic conditional update: only PENDING -> PAID succeeds
    const updated = await tx.invoice.updateMany({
      where: {
        id: invoice.id,
        status: 'PENDING',
      },
      data: {
        status: 'PAID',
        paymentDate: new Date(),
        paymentMethod: validation?.card_type || 'SSLCOMMERZ',
      },
    });

    // Another concurrent callback (e.g. IPN vs success redirect) already completed it
    if (updated.count === 0) {
      return { status: 'PAID', alreadyProcessed: true };
    }

    const existingEnrollment = await tx.enrollment.findUnique({
      where: {
        studentId_courseId: {
          studentId: invoice.studentId,
          courseId: invoice.courseId,
        },
      },
    });

    // Enforce capacity atomically (with Course row lock); if full, transaction rolls back
    if (!existingEnrollment || existingEnrollment.status !== 'ACTIVE') {
      await assertCourseHasCapacity(tx, invoice.courseId, { lockRow: true });
    }

    if (!existingEnrollment) {
      await tx.enrollment.create({
        data: {
          studentId: invoice.studentId,
          courseId: invoice.courseId,
          status: 'ACTIVE',
        },
      });
    } else if (existingEnrollment.status !== 'ACTIVE') {
      await tx.enrollment.update({
        where: { id: existingEnrollment.id },
        data: { status: 'ACTIVE' },
      });
    }

    return { status: 'PAID', alreadyProcessed: false };
  });
};

const markPaymentFailedOrCancelled = async (
  tranId: string,
  targetStatus: 'FAILED' | 'CANCELLED'
) => {
  if (!tranId) {
    throw new AppError(400, 'Transaction ID is required');
  }

  return await prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { transactionId: tranId },
    });

    if (!invoice) {
      throw new AppError(404, 'Invoice not found');
    }

    // Idempotent if already in the target status
    if (invoice.status === targetStatus) {
      return { status: invoice.status, alreadyProcessed: true };
    }

    // Never downgrade a PAID or non-PENDING invoice
    if (invoice.status !== 'PENDING') {
      throw new AppError(
        400,
        `Cannot mark invoice as ${targetStatus} from ${invoice.status} state`
      );
    }

    await tx.invoice.updateMany({
      where: {
        id: invoice.id,
        status: 'PENDING',
      },
      data: {
        status: targetStatus,
      },
    });

    return { status: targetStatus, alreadyProcessed: false };
  });
};

export const PaymentServices = {
  createPendingPayment,
  confirmPaymentAndEnroll,
  getMyPayments,
  getAllPayments,
  initPayment,
  verifyAndCompletePayment,
  markPaymentFailedOrCancelled,
};
