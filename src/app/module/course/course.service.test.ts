import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { prisma } from '../../lib/prisma.js';
import { CourseServices } from './course.service.js';
import { CourseValidations } from './course.validation.js';
import { TeacherApplicationValidations } from '../teacherApplication/teacherApplication.validation.js';

type AnyFn = (...args: any[]) => any;
type MockFn = jest.Mock<AnyFn>;

jest.mock('../../lib/prisma.js', () => ({
  prisma: {
    course: { findFirst: jest.fn(), create: jest.fn() },
    teacher: { findUnique: jest.fn() },
    enrollment: { findMany: jest.fn() },
  },
}));

const db = prisma as unknown as {
  course: { findFirst: MockFn; create: MockFn };
  teacher: { findUnique: MockFn };
  enrollment: { findMany: MockFn };
};

beforeEach(() => {
  [db.course.findFirst, db.course.create, db.teacher.findUnique, db.enrollment.findMany].forEach(
    (fn) => fn.mockReset()
  );
});

describe('Course contracts & roster (M9)', () => {
  it('createCourse succeeds without teacherApplicantId (unassigned course)', async () => {
    db.course.create.mockResolvedValue({
      id: 'course_1',
      title: 'Physics 101',
      courseFee: 4000,
      teacherId: null,
      teacherApplicantId: null,
    });

    const result = await CourseServices.createCourse({
      title: 'Physics 101',
      courseFee: 4000,
    });

    expect(result.id).toBe('course_1');
    expect(db.course.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        title: 'Physics 101',
        courseFee: 4000,
        teacherId: null,
        teacherApplicantId: null,
      }),
    });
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

  it('updateCourseValidationSchema allows title-only updates without courseFee', () => {
    const parsed = CourseValidations.updateCourseValidationSchema.safeParse({
      title: 'Updated Title',
    });
    expect(parsed.success).toBe(true);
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
