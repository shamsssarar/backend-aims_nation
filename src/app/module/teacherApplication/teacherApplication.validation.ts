import { z } from 'zod';

const submitApplicationSchema = z.object({
  name: z.string('Name is required').trim().min(1, 'Name is required').max(150),
  email: z.string('Email is required').trim().email('Invalid email address').max(255),
  phone: z.string('Phone number is required').trim().min(5).max(20),
  specialty: z.string('Specialty (e.g., Robotics, Cooking) is required').trim().min(1).max(150),
  experience: z.string().max(1000).optional(),
  resumeLink: z
    .string('Resume link is required')
    .trim()
    .url('Resume link must be a valid URL')
    .refine((url) => /^https?:\/\//i.test(url), 'Resume link must use http:// or https://')
    .max(2000),
  message: z.string().max(3000).optional(),
});

// Admin might want to just update the status (e.g., to REVIEWED or REJECTED); HIRED must go through /:id/hire
const updateStatusSchema = z.object({
  status: z.enum(['PENDING', 'REVIEWED', 'REJECTED']),
});

const hireApplicantSchema = z.object({
  salary: z
    .number('Starting salary is required')
    .int('Starting salary must be a whole number')
    .nonnegative('Starting salary cannot be negative'),
  bio: z.string().max(2000).optional(),
});

export const TeacherApplicationValidations = {
  submitApplicationSchema,
  updateStatusSchema,
  hireApplicantSchema,
};
