import AppError from '../errorHelpers/AppError.js';
import { prisma } from '../lib/prisma.js';

export type CourseAccessUser = {
  id: string;
  role?: string | undefined;
};

/**
 * Ensures an authenticated ADMIN or TEACHER is allowed to access a course.
 * - ADMIN: allowed for any existing course (including soft-deleted/archived courses).
 * - TEACHER: allowed ONLY for active (non-deleted) courses assigned as `course.teacherId`.
 */
export const assertStaffCourseAccess = async (
  authUser: CourseAccessUser,
  courseId: string
) => {
  const role = authUser.role?.toUpperCase();

  const course = await prisma.course.findFirst({
    where: role === 'ADMIN' ? { id: courseId } : { id: courseId, deletedAt: null },
    select: { id: true, teacherId: true },
  });

  if (!course) {
    throw new AppError(404, 'Course not found.');
  }

  if (role === 'ADMIN') {
    return { course, teacher: null };
  }

  if (role === 'TEACHER') {
    const teacher = await prisma.teacher.findUnique({
      where: { userId: authUser.id },
      select: { id: true },
    });

    if (!teacher) {
      throw new AppError(403, 'Teacher profile not found.');
    }

    if (course.teacherId !== teacher.id) {
      throw new AppError(403, 'You do not have permission to access this course.');
    }

    return { course, teacher };
  }

  throw new AppError(403, 'You do not have permission to access this course.');
};
