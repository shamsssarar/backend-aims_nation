import { z } from 'zod';

const optionalTeacherIdField = z.preprocess(
  (val) => (val === '' ? null : val),
  z.string().min(1).nullable().optional()
);

const createCourseValidationSchema = z.object({
  title: z
    .string('Course title is required')
    .trim()
    .min(3, 'Title must be at least 3 characters long')
    .max(200, 'Title must be at most 200 characters long'),
  description: z.string().max(5000, 'Description must be at most 5000 characters long').optional(),
  courseFee: z
    .number('Course fee is required')
    .int('Course fee must be a whole number')
    .nonnegative('Course fee cannot be negative'),
  maxCapacity: z
    .number()
    .int('Max capacity must be a whole number')
    .positive('Max capacity must be at least 1')
    .max(500, 'Max capacity cannot exceed 500')
    .optional(),
  teacherId: optionalTeacherIdField,
});

const updateCourseValidationSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Title must be at least 3 characters long')
    .max(200, 'Title must be at most 200 characters long')
    .optional(),
  description: z.string().max(5000, 'Description must be at most 5000 characters long').optional(),
  courseFee: z
    .number()
    .int('Course fee must be a whole number')
    .nonnegative('Course fee cannot be negative')
    .optional(),
  maxCapacity: z
    .number()
    .int('Max capacity must be a whole number')
    .positive('Max capacity must be at least 1')
    .max(500, 'Max capacity cannot exceed 500')
    .optional(),
  teacherId: optionalTeacherIdField,
});

const assignTeacherValidationSchema = z.object({
  teacherId: z.preprocess((val) => (val === '' ? null : val), z.string().min(1).nullable()),
});

export const CourseValidations = {
  createCourseValidationSchema,
  updateCourseValidationSchema,
  assignTeacherValidationSchema,
};
