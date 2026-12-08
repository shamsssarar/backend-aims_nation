import AppError from '../errorHelpers/AppError.js';
import { prisma } from '../lib/prisma.js';

/**
 * Resolves an active Teacher by either `Teacher.id` or `User.id`.
 * Strictly requires the linked User to have `deletedAt: null` and `role: 'TEACHER'`.
 */
export const assertActiveTeacher = async (teacherIdentifier: string) => {
  const teacher = await prisma.teacher.findFirst({
    where: {
      OR: [{ id: teacherIdentifier }, { userId: teacherIdentifier }],
      user: {
        deletedAt: null,
        role: 'TEACHER',
      },
    },
    select: {
      id: true,
      userId: true,
    },
  });

  if (!teacher) {
    throw new AppError(404, 'Active teacher not found.');
  }

  return teacher;
};
