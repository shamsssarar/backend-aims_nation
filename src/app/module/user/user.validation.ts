import { z } from 'zod';

const createUserValidationSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: z.string().email('Invalid email'),
});

const updateUserValidationSchema = z.object({
  name: z.string().min(1, 'Name is required').optional(),
  email: z.string().email('Invalid email').optional(),
});

const updateUserRoleValidationSchema = z.object({
  role: z.enum(['ADMIN', 'TEACHER', 'STUDENT']),
});

export const userValidations = {
  createUserValidationSchema,
  updateUserValidationSchema,
  updateUserRoleValidationSchema,
};
