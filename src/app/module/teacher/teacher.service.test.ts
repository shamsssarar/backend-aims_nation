import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import { TeacherServices } from './teacher.service.js';

type AnyFn = (...args: any[]) => any;
type MockFn = jest.Mock<AnyFn>;

jest.mock('../../lib/prisma.js', () => ({
  prisma: {
    teacher: { findFirst: jest.fn(), findMany: jest.fn() },
    course: { findFirst: jest.fn(), update: jest.fn() },
  },
}));

const db = prisma as unknown as {
  teacher: { findFirst: MockFn; findMany: MockFn };
  course: { findFirst: MockFn; update: MockFn };
};

beforeEach(() => {
  [db.teacher.findFirst, db.teacher.findMany, db.course.findFirst, db.course.update].forEach((fn) =>
    fn.mockReset()
  );
});

describe('TeacherServices course assignment workflow', () => {
  it('assignCourseToTeacher resolves active teacher by Teacher.id or User.id and assigns course', async () => {
    db.teacher.findFirst.mockResolvedValue({ id: 'teacher_1', userId: 'user_teacher_1' });
    db.course.findFirst.mockResolvedValue({ id: 'course_1' });
    db.course.update.mockResolvedValue({
      id: 'course_1',
      teacherId: 'teacher_1',
      teacher: { id: 'teacher_1', user: { id: 'user_teacher_1', name: 'Jane', email: 'j@e.com', image: null } },
    });

    const result = await TeacherServices.assignCourseToTeacher('user_teacher_1', 'course_1');

    expect(db.teacher.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [{ id: 'user_teacher_1' }, { userId: 'user_teacher_1' }],
          user: { deletedAt: null, role: 'TEACHER' },
        },
      })
    );
    expect(db.course.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'course_1' },
        data: { teacherId: 'teacher_1' },
      })
    );
    expect(result.teacherId).toBe('teacher_1');
  });

  it('assignCourseToTeacher rejects departed/inactive teachers with 404', async () => {
    db.teacher.findFirst.mockResolvedValue(null);

    await expect(
      TeacherServices.assignCourseToTeacher('departed_teacher', 'course_1')
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 404,
      message: 'Active teacher not found.',
    });

    expect(db.course.update).not.toHaveBeenCalled();
  });

  it('unassignCourseFromTeacher clears teacherId when course belongs to that teacher', async () => {
    db.teacher.findFirst.mockResolvedValue({ id: 'teacher_1', userId: 'user_teacher_1' });
    db.course.findFirst.mockResolvedValue({ id: 'course_1', teacherId: 'teacher_1' });
    db.course.update.mockResolvedValue({ id: 'course_1', teacherId: null, teacher: null });

    const result = await TeacherServices.unassignCourseFromTeacher('teacher_1', 'course_1');

    expect(db.course.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'course_1' },
        data: { teacherId: null },
      })
    );
    expect(result.teacherId).toBeNull();
  });

  it('unassignCourseFromTeacher rejects with 400 if course is assigned to a different teacher', async () => {
    db.teacher.findFirst.mockResolvedValue({ id: 'teacher_1', userId: 'user_teacher_1' });
    db.course.findFirst.mockResolvedValue({ id: 'course_1', teacherId: 'teacher_2' });

    await expect(
      TeacherServices.unassignCourseFromTeacher('teacher_1', 'course_1')
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 400,
    });

    expect(db.course.update).not.toHaveBeenCalled();
  });
});
