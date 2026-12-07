import { z } from 'zod';

const createStudentProfileSchema = z.object({
  contactNo: z
    .string('Parent contact number is required')
    .trim()
    .max(15, 'Contact number must be at most 15 characters long')
    .optional(),
  schoolGrade: z.string('School grade is required').trim().min(1).max(50),
  address: z.string().trim().max(300).optional(),
  dateOfBirth: z.string().max(50).optional(), // Expecting an ISO date string from the frontend
});

export const ProfileValidations = {
  createStudentProfileSchema,
};
