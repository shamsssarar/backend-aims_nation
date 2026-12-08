import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import { userServices } from './user.service.js';

type AnyFn = (...args: any[]) => any;
type MockFn = jest.Mock<AnyFn>;

jest.mock('../../lib/prisma.js', () => ({
  prisma: {
    user: { findFirst: jest.fn(), update: jest.fn() },
    course: { updateMany: jest.fn() },
    session: { deleteMany: jest.fn() },
    $transaction: jest.fn(),
  },
}));

const db = prisma as unknown as {
  user: { findFirst: MockFn; update: MockFn };
  course: { updateMany: MockFn };
  session: { deleteMany: MockFn };
  $transaction: MockFn;
};

beforeEach(() => {
  [
    db.user.findFirst,
    db.user.update,
    db.course.updateMany,
    db.session.deleteMany,
    db.$transaction,
  ].forEach((fn) => fn.mockReset());

  db.$transaction.mockImplementation(async (cb: AnyFn) => cb(db));
});

describe('userServices teacher offboarding & demotion cleanup', () => {
  it('deleteUser unassigns courses, revokes sessions, and soft-deletes the user', async () => {
    db.user.findFirst.mockResolvedValue({
      id: 'user_teacher_1',
      role: 'TEACHER',
      teacherProfile: { id: 'teacher_profile_1' },
    });
    db.user.update.mockResolvedValue({ id: 'user_teacher_1', deletedAt: new Date() });

    await userServices.deleteUser('user_teacher_1');

    expect(db.course.updateMany).toHaveBeenCalledWith({
      where: { teacherId: 'teacher_profile_1' },
      data: { teacherId: null },
    });
    expect(db.session.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user_teacher_1' },
    });
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: 'user_teacher_1' },
      data: { deletedAt: expect.any(Date) },
    });
  });

  it('updateUserRole unassigns courses when demoting a TEACHER to STUDENT', async () => {
    db.user.findFirst.mockResolvedValue({
      id: 'user_teacher_1',
      role: 'TEACHER',
      teacherProfile: { id: 'teacher_profile_1' },
    });
    db.user.update.mockResolvedValue({ id: 'user_teacher_1', role: 'STUDENT' });

    await userServices.updateUserRole('user_teacher_1', 'STUDENT', 'admin_1');

    expect(db.course.updateMany).toHaveBeenCalledWith({
      where: { teacherId: 'teacher_profile_1' },
      data: { teacherId: null },
    });
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: 'user_teacher_1' },
      data: { role: 'STUDENT' },
    });
  });

  it('deleteUser throws 404 when user does not exist or is already soft-deleted', async () => {
    db.user.findFirst.mockResolvedValue(null);

    await expect(userServices.deleteUser('missing_user')).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 404,
      message: 'User not found.',
    });
  });
});
