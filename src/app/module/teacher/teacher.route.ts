// src/app/module/teacher/teacher.route.ts
import express from 'express';
import { TeacherController } from './teacher.controller.js';
import checkAuth from '../../middleware/checkAuth.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import {
  assignCourseToTeacherSchema,
  updateTeacherValidationSchema,
} from './teacher.validation.js';

const router = express.Router();

// Only TEACHERS and ADMINS are allowed to view this
router.get('/my-classes', checkAuth(['TEACHER', 'ADMIN']), TeacherController.getMyClasses);

router.get(
  '/',
  checkAuth(['ADMIN']), // Only Admins need the full list of active teachers to assign them
  TeacherController.getAllTeachers
);

router.post(
  '/:id/assign-course',
  checkAuth(['ADMIN']),
  validateRequest(assignCourseToTeacherSchema),
  TeacherController.assignCourse
);

router.delete(
  '/:id/courses/:courseId',
  checkAuth(['ADMIN']),
  TeacherController.unassignCourse
);

router.patch(
  '/:id',
  checkAuth(['ADMIN']), // Only Admins can edit teacher profiles
  validateRequest(updateTeacherValidationSchema),
  TeacherController.updateTeacher
);

export const TeacherRoutes = router;
