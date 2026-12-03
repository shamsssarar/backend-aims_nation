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
  const result = await prisma.user.findMany();
  return result;
};

const getUserById = async (id: string): Promise<User | null> => {
  const result = await prisma.user.findUnique({
    where: { id },
  });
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

  const existingUser = await prisma.user.findUnique({
    where: { id: targetUserId },
  });

  if (!existingUser) {
    throw new AppError(404, 'User not found.');
  }

  const result = await prisma.user.update({
    where: { id: targetUserId },
    data: { role },
  });
  return result;
};

const deleteUser = async (id: string): Promise<User> => {
  const result = await prisma.user.delete({
    where: { id },
  });
  return result;
};

export const userServices = {
  createUser,
  getAllUsers,
  getUserById,
  updateUser,
  updateUserRole,
  deleteUser,
};
