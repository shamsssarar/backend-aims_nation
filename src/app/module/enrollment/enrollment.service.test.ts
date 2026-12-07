import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import { EnrollmentServices } from './enrollment.service.js';

type AnyFn = (...args: any[]) => any;
type MockFn = jest.Mock<AnyFn>;

jest.mock('../../lib/prisma.js', () => ({
  prisma: {
    teacher: { findUnique: jest.fn() },
    student: { findUnique: jest.fn() },
    course: { findFirst: jest.fn() },
    invoice: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    enrollment: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
  },
}));

const db = prisma as unknown as {
  teacher: { findUnique: MockFn };
  student: { findUnique: MockFn };
  course: { findFirst: MockFn };
  invoice: { findFirst: MockFn; create: MockFn; update: MockFn };
  enrollment: {
    count: MockFn;
    findMany: MockFn;
    findUnique: MockFn;
    create: MockFn;
    update: MockFn;
  };
  $transaction: MockFn;
  $queryRaw: MockFn;
};

beforeEach(() => {
  [
    db.teacher.findUnique,
    db.student.findUnique,
    db.course.findFirst,
    db.invoice.findFirst,
    db.invoice.create,
    db.invoice.update,
    db.enrollment.count,
    db.enrollment.findMany,
    db.enrollment.findUnique,
    db.enrollment.create,
    db.enrollment.update,
    db.$transaction,
    db.$queryRaw,
  ].forEach((fn) => fn.mockReset());

  db.$transaction.mockImplementation(async (cb: AnyFn) => cb(db));
  db.$queryRaw.mockResolvedValue([{ id: 'course_1', maxCapacity: 20, deletedAt: null }]);
  db.enrollment.count.mockResolvedValue(1);
  db.enrollment.findMany.mockResolvedValue([{ id: 'enr_1' }]);
});

describe('EnrollmentServices.getAllEnrollments (M3)', () => {
  it('allows ADMIN to query all enrollments without injecting studentId and defaults sort to enrollmentDate', async () => {
    const result = await EnrollmentServices.getAllEnrollments(
      { searchTerm: 'alice' },
      { id: 'admin_user_1', role: 'ADMIN' }
    );

    expect(result.meta.total).toBe(1);
    expect(db.teacher.findUnique).not.toHaveBeenCalled();

    const findManyArg = db.enrollment.findMany.mock.calls[0]?.[0];
    expect(findManyArg.where.studentId).toBeUndefined();
    expect(findManyArg.orderBy).toEqual({ enrollmentDate: 'desc' });
    // Nested 3-part searchableFields must use to-one relation nesting (never `some`)
    expect(findManyArg.where.OR).toEqual([
      { course: { title: { contains: 'alice', mode: 'insensitive' } } },
      { student: { user: { name: { contains: 'alice', mode: 'insensitive' } } } },
      { student: { user: { email: { contains: 'alice', mode: 'insensitive' } } } },
    ]);
  });

  it('scopes TEACHER queries to courses they own', async () => {
    db.teacher.findUnique.mockResolvedValue({ id: 'teacher_profile_1' });

    await EnrollmentServices.getAllEnrollments(
      {},
      { id: 'teacher_user_1', role: 'TEACHER' }
    );

    expect(db.teacher.findUnique).toHaveBeenCalledWith({
      where: { userId: 'teacher_user_1' },
      select: { id: true },
    });

    const findManyArg = db.enrollment.findMany.mock.calls[0]?.[0];
    const countArg = db.enrollment.count.mock.calls[0]?.[0];
    expect(findManyArg.where.course).toEqual({ teacherId: 'teacher_profile_1' });
    expect(countArg.where.course).toEqual({ teacherId: 'teacher_profile_1' });
  });

  it('rejects TEACHER without a teacher profile with 403', async () => {
    db.teacher.findUnique.mockResolvedValue(null);

    await expect(
      EnrollmentServices.getAllEnrollments({}, { id: 'teacher_user_1', role: 'TEACHER' })
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 403,
      message: 'Teacher profile not found.',
    });
  });

  it('rejects STUDENT callers with 403', async () => {
    await expect(
      EnrollmentServices.getAllEnrollments({}, { id: 'student_user_1', role: 'STUDENT' })
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 403,
    });
  });
});

describe('EnrollmentServices.createEnrollment (M7)', () => {
  beforeEach(() => {
    db.student.findUnique.mockResolvedValue({ id: 'stu_1' });
    db.course.findFirst.mockResolvedValue({ id: 'course_1', courseFee: 5000, deletedAt: null });
    db.enrollment.findUnique.mockResolvedValue(null);
    db.invoice.findFirst.mockResolvedValue(null);
    db.enrollment.create.mockResolvedValue({ id: 'enr_1', status: 'ACTIVE' });
  });

  it('records amount: 0 with MANUAL_ADMIN when no paymentMethod is provided so revenue is not inflated', async () => {
    await EnrollmentServices.createEnrollment({ studentId: 'stu_1', courseId: 'course_1' });

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.invoice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        studentId: 'stu_1',
        courseId: 'course_1',
        amount: 0,
        paymentMethod: 'MANUAL_ADMIN',
        status: 'PAID',
      }),
    });
  });

  it('records courseFee revenue when an explicit paymentMethod is provided', async () => {
    await EnrollmentServices.createEnrollment({
      studentId: 'stu_1',
      courseId: 'course_1',
      paymentMethod: 'CASH',
    });

    expect(db.invoice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        amount: 5000,
        paymentMethod: 'CASH',
        status: 'PAID',
      }),
    });
  });

  it('cancels any PENDING invoice and records 0-amount MANUAL_WAIVED when waiveFee is true', async () => {
    db.invoice.findFirst.mockResolvedValue({ id: 'inv_pending', status: 'PENDING' });

    await EnrollmentServices.createEnrollment({
      studentId: 'stu_1',
      courseId: 'course_1',
      waiveFee: true,
    });

    expect(db.invoice.update).toHaveBeenCalledWith({
      where: { id: 'inv_pending' },
      data: { status: 'CANCELLED' },
    });
    expect(db.invoice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        amount: 0,
        paymentMethod: 'MANUAL_WAIVED',
        status: 'PAID',
      }),
    });
  });

  it('reactivates a DROPPED enrollment inside the transaction instead of creating a duplicate', async () => {
    db.enrollment.findUnique.mockResolvedValue({ id: 'enr_dropped', status: 'DROPPED' });
    db.enrollment.update.mockResolvedValue({ id: 'enr_dropped', status: 'ACTIVE' });

    const result = await EnrollmentServices.createEnrollment({
      studentId: 'stu_1',
      courseId: 'course_1',
    });

    expect(result).toMatchObject({ id: 'enr_dropped', status: 'ACTIVE' });
    expect(db.enrollment.create).not.toHaveBeenCalled();
    expect(db.enrollment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'enr_dropped' },
        data: { status: 'ACTIVE' },
      })
    );
  });
});
