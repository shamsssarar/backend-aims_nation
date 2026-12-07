import { Prisma, PrismaClient } from '@prisma/client';
import AppError from '../errorHelpers/AppError.js';

type PrismaTxOrClient = PrismaClient | Prisma.TransactionClient;

/**
 * Verifies that an active (non-deleted) course has remaining capacity before checkout or enrollment.
 * When `lockRow: true` is passed inside a transaction, acquires a PostgreSQL `FOR UPDATE` row lock
 * on the Course record so concurrent last-seat enrollments serialize safely.
 */
export const assertCourseHasCapacity = async (
  db: PrismaTxOrClient,
  courseId: string,
  options?: { lockRow?: boolean }
) => {
  let maxCapacity: number;

  if (options?.lockRow && typeof (db as any).$queryRaw === 'function') {
    const rows = await db.$queryRaw<
      Array<{ id: string; maxCapacity: number; deletedAt: Date | null }>
    >`SELECT id, "maxCapacity", "deletedAt" FROM "Course" WHERE id = ${courseId} FOR UPDATE`;

    const course = rows[0];
    if (!course || course.deletedAt) {
      throw new AppError(404, 'Course not found.');
    }
    maxCapacity = course.maxCapacity;
  } else {
    const course = await db.course.findFirst({
      where: { id: courseId, deletedAt: null },
      select: { id: true, maxCapacity: true },
    });

    if (!course) {
      throw new AppError(404, 'Course not found.');
    }
    maxCapacity = course.maxCapacity;
  }

  const activeCount = await db.enrollment.count({
    where: {
      courseId,
      status: 'ACTIVE',
    },
  });

  if (activeCount >= maxCapacity) {
    throw new AppError(409, 'Course has reached maximum capacity.');
  }

  return { activeCount, maxCapacity };
};
