import { z } from 'zod';

export const updateTeacherValidationSchema = z.object({
  contactNo: z
    .string()
    .trim()
    .max(15, 'Contact number must be at most 15 characters long')
    .optional(),
  salary: z
    .number()
    .int('Salary must be a whole number')
    .nonnegative('Salary cannot be negative')
    .optional(),
});

export const assignCourseToTeacherSchema = z.object({
  courseId: z.string('Course ID is required').trim().min(1, 'Course ID is required'),
});
