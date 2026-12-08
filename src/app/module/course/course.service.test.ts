import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import { CourseServices } from './course.service.js';
import { CourseValidations } from './course.validation.js';
import { TeacherApplicationValidations } from '../teacherApplication/teacherApplication.validation.js';

type AnyFn = (...args: any[]) => any;
type MockFn = jest.Mock<AnyFn>;

jest.mock('../../lib/prisma.js', () => ({
  prisma: {
    course: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    teacher: { findUnique: jest.fn(), findFirst: jest.fn() },
    enrollment: { findMany: jest.fn() },
  },
}));

const db = prisma as unknown as {
  course: { findFirst: MockFn; create: MockFn; update: MockFn };
  teacher: { findUnique: MockFn; findFirst: MockFn };
  enrollment: { findMany: MockFn };
};

beforeEach(() => {
  [
    db.course.findFirst,
    db.course.create,
    db.course.update,
    db.teacher.findUnique,
    db.teacher.findFirst,
    db.enrollment.findMany,
  ].forEach((fn) => fn.mockReset());
});

describe('Course contracts, active teacher integrity & roster', () => {
  it('createCourse succeeds without teacherId (unassigned course)', async () => {
    db.course.create.mockResolvedValue({
      id: 'course_1',
      title: 'Physics 101',
      courseFee: 4000,
      teacherId: null,
      teacher: null,
    });

    const result = await CourseServices.createCourse({
      title: 'Physics 101',
      courseFee: 4000,
    });

    expect(result.id).toBe('course_1');
    expect(result.teacher).toBeNull();
    expect(db.course.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'Physics 101',
          courseFee: 4000,
          teacherId: null,
        }),
      })
    );
  });

  it('createCourse rejects assigning an inactive or non-existent teacher with 404', async () => {
    db.teacher.findFirst.mockResolvedValue(null);

    await expect(
      CourseServices.createCourse({
        title: 'Physics 101',
        courseFee: 4000,
        teacherId: 'departed_teacher_1',
      })
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 404,
      message: 'Active teacher not found.',
    });

    expect(db.course.create).not.toHaveBeenCalled();
  });

  it('getCourseById strips departed/soft-deleted teacher and returns teacher: null', async () => {
    db.course.findFirst.mockResolvedValue({
      id: 'course_1',
      title: 'Physics 101',
      teacherId: 'teacher_old',
      teacher: {
        id: 'teacher_old',
        user: {
          id: 'user_old',
          name: 'Departed Teacher',
          email: 'old@example.com',
          image: null,
          role: 'TEACHER',
          deletedAt: new Date(),
        },
      },
    });

    const result = (await CourseServices.getCourseById('course_1')) as any;

    expect(result.teacher).toBeNull();
    expect(result.teacherId).toBeNull();
  });

  it('updateCourse supports explicitly unassigning a teacher with teacherId: null', async () => {
    db.course.findFirst.mockResolvedValue({ id: 'course_1' });
    db.course.update.mockResolvedValue({
      id: 'course_1',
      title: 'Physics 101',
      teacherId: null,
      teacher: null,
    });

    const result = (await CourseServices.updateCourse('course_1', { teacherId: null })) as any;

    expect(db.course.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'course_1' },
        data: { teacherId: null },
      })
    );
    expect(result.teacher).toBeNull();
  });

  it('getCourseRoster allows ADMIN without requiring a Teacher profile', async () => {
    db.course.findFirst.mockResolvedValue({ id: 'course_1', teacherId: 'teacher_1' });
    db.enrollment.findMany.mockResolvedValue([]);

    const roster = await CourseServices.getCourseRoster(
      { id: 'admin_1', role: 'ADMIN' },
      'course_1'
    );

    expect(roster).toEqual([]);
    expect(db.teacher.findUnique).not.toHaveBeenCalled();
  });

  it('updateCourseValidationSchema allows title-only updates, empty string, and nullable teacherId', () => {
    expect(
      CourseValidations.updateCourseValidationSchema.safeParse({
        title: 'Updated Title',
      }).success
    ).toBe(true);

    expect(
      CourseValidations.updateCourseValidationSchema.safeParse({
        teacherId: null,
      }).success
    ).toBe(true);

    const emptyCreate = CourseValidations.createCourseValidationSchema.safeParse({
      title: 'Chemistry 101',
      courseFee: 3000,
      teacherId: '',
    });
    expect(emptyCreate.success).toBe(true);
    if (emptyCreate.success) {
      expect(emptyCreate.data.teacherId).toBeNull();
    }
  });
});

describe('Input validation hardening (M10)', () => {
  it('rejects negative or decimal courseFee in createCourseValidationSchema', () => {
    expect(
      CourseValidations.createCourseValidationSchema.safeParse({
        title: 'Math',
        courseFee: -100,
      }).success
    ).toBe(false);

    expect(
      CourseValidations.createCourseValidationSchema.safeParse({
        title: 'Math',
        courseFee: 99.5,
      }).success
    ).toBe(false);
  });

  it('rejects javascript: resumeLink and invalid email in submitApplicationSchema', () => {
    const xssPayload = TeacherApplicationValidations.submitApplicationSchema.safeParse({
      name: 'Alice',
      email: 'alice@example.com',
      phone: '01711111111',
      specialty: 'Robotics',
      resumeLink: 'javascript:alert(1)',
    });
    expect(xssPayload.success).toBe(false);

    const badEmail = TeacherApplicationValidations.submitApplicationSchema.safeParse({
      name: 'Alice',
      email: 'not-an-email',
      phone: '01711111111',
      specialty: 'Robotics',
      resumeLink: 'https://example.com/cv.pdf',
    });
    expect(badEmail.success).toBe(false);
  });
});
