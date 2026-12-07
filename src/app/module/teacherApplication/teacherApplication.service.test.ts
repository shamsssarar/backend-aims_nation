import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import { TeacherApplicationServices } from './teacherApplication.service.js';
import { TeacherApplicationValidations } from './teacherApplication.validation.js';

type AnyFn = (...args: any[]) => any;
type MockFn = jest.Mock<AnyFn>;

jest.mock('../../lib/prisma.js', () => ({
  prisma: {
    teacherApplication: {
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    user: { findUnique: jest.fn(), create: jest.fn() },
    account: { create: jest.fn() },
    teacher: { create: jest.fn() },
    $transaction: jest.fn(),
  },
}));

const db = prisma as unknown as {
  teacherApplication: { findUnique: MockFn; update: MockFn; updateMany: MockFn };
  user: { findUnique: MockFn; create: MockFn };
  account: { create: MockFn };
  teacher: { create: MockFn };
  $transaction: MockFn;
};

beforeEach(() => {
  [
    db.teacherApplication.findUnique,
    db.teacherApplication.update,
    db.teacherApplication.updateMany,
    db.user.findUnique,
    db.user.create,
    db.account.create,
    db.teacher.create,
    db.$transaction,
  ].forEach((fn) => fn.mockReset());

  db.$transaction.mockImplementation(async (cb: AnyFn) => cb(db));
});

describe('TeacherApplication (M8)', () => {
  it('updateStatusSchema rejects HIRED status', () => {
    const parsed = TeacherApplicationValidations.updateStatusSchema.safeParse({ status: 'HIRED' });
    expect(parsed.success).toBe(false);
  });

  it('updateApplicationStatus rejects setting HIRED directly with 400', async () => {
    await expect(
      TeacherApplicationServices.updateApplicationStatus('app_1', 'HIRED' as any)
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 400,
    });

    expect(db.teacherApplication.update).not.toHaveBeenCalled();
  });

  it('updateApplicationStatus refuses to change status of an already HIRED applicant', async () => {
    db.teacherApplication.findUnique.mockResolvedValue({ id: 'app_1', status: 'HIRED' });

    await expect(
      TeacherApplicationServices.updateApplicationStatus('app_1', 'REJECTED')
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 400,
      message: 'Cannot change status of an already hired applicant.',
    });

    expect(db.teacherApplication.update).not.toHaveBeenCalled();
  });

  it('hireApplicant rejects concurrent double-hire with 409 when updateMany affects 0 rows', async () => {
    db.teacherApplication.findUnique.mockResolvedValue({
      id: 'app_1',
      name: 'Jane Doe',
      email: 'jane@example.com',
      specialty: 'Math',
      status: 'REVIEWED',
    });
    db.teacherApplication.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      TeacherApplicationServices.hireApplicant('app_1', { salary: 30000 })
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 409,
    });

    expect(db.user.create).not.toHaveBeenCalled();
    expect(db.teacher.create).not.toHaveBeenCalled();
  });
});
