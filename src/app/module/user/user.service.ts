import { Role, User } from '@prisma/client';
import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';

const createUser = async (payload: { name: string; email: string }): Promise<User> => {
  const result = await prisma.user.create({
    data: payload,
  });
  return result;
};

const getAllUsers = async (): Promise<User[]> => {
  const result = await prisma.user.findMany({
    where: { deletedAt: null },
  });
  return result;
};

const getUserById = async (id: string): Promise<User> => {
  const result = await prisma.user.findFirst({
    where: { id, deletedAt: null },
  });
  if (!result) {
    throw new AppError(404, 'User not found.');
  }
  return result;
};

const updateUser = async (
  id: string,
  payload: Partial<{ name: string; email: string }>
): Promise<User> => {
  const data: Partial<{ name: string; email: string }> = {};
  if (payload.name !== undefined) data.name = payload.name;
  if (payload.email !== undefined) data.email = payload.email;

  const result = await prisma.user.update({
    where: { id },
    data,
  });
  return result;
};

const updateUserRole = async (
  targetUserId: string,
  role: Role,
  actorUserId: string
): Promise<User> => {
  if (targetUserId === actorUserId) {
    throw new AppError(400, 'You cannot change your own role.');
  }

  return await prisma.$transaction(async (tx) => {
    const existingUser = await tx.user.findFirst({
      where: { id: targetUserId, deletedAt: null },
      include: { teacherProfile: { select: { id: true } } },
    });

    if (!existingUser) {
      throw new AppError(404, 'User not found.');
    }

    // If demoting/moving a TEACHER out of the TEACHER role, unassign all their courses
    if (existingUser.role === 'TEACHER' && role !== 'TEACHER' && existingUser.teacherProfile) {
      await tx.course.updateMany({
        where: { teacherId: existingUser.teacherProfile.id },
        data: { teacherId: null },
      });
    }

    return await tx.user.update({
      where: { id: targetUserId },
      data: { role },
    });
  });
};

const deleteUser = async (id: string): Promise<User> => {
  return await prisma.$transaction(async (tx) => {
    const existingUser = await tx.user.findFirst({
      where: { id, deletedAt: null },
      include: { teacherProfile: { select: { id: true } } },
    });

    if (!existingUser) {
      throw new AppError(404, 'User not found.');
    }

    // 1. If offboarding a teacher, cleanly unassign all their courses
    if (existingUser.teacherProfile) {
      await tx.course.updateMany({
        where: { teacherId: existingUser.teacherProfile.id },
        data: { teacherId: null },
      });
    }

    // 2. Revoke all active sessions immediately
    await tx.session.deleteMany({
      where: { userId: id },
    });

    // 3. Soft-delete the user to preserve academic history (WeeklyReports, StudyMaterials)
    return await tx.user.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  });
};

export const userServices = {
  createUser,
  getAllUsers,
  getUserById,
  updateUser,
  updateUserRole,
  deleteUser,
};
