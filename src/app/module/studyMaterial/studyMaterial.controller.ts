import { Request, Response } from 'express';

import { StudyMaterialServices } from './studyMaterial.service.js';
import { catchAsync } from '../../shared/catchAsync.js';
import { sendResponse } from '../../shared/sendRespose.js';
import AppError from '../../errorHelpers/AppError.js';
import {
  deleteFileFromCloudinary,
  uploadFileToCloudinary,
} from '../../utils/cloudinary.js';
import { assertStaffCourseAccess } from '../../utils/assertCourseAccess.js';

const getMaterialsForCourse = catchAsync(async (req: Request, res: Response) => {
  const authUserId = req.user?.id as string;
  const role = (req.user as any).role?.toUpperCase();
  const { courseId } = req.params;

  let result;
  // Route logic based on who is asking
  if (role === 'STUDENT') {
    result = await StudyMaterialServices.getMaterialsForStudent(authUserId, courseId as string);
  } else {
    // Admins can access any course; Teachers must be assigned to the course
    result = await StudyMaterialServices.getMaterialsForCourseTeacher(courseId as string, {
      id: authUserId,
      role,
    });
  }

  sendResponse(res, {
    httpStatusCode: 200,
    success: true,
    message: 'Materials retrieved successfully',
    data: result,
  });
});

const deleteStudyMaterial = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const authUser = (req as any).user;
  const result = await StudyMaterialServices.deleteStudyMaterial(id as string, authUser);

  sendResponse(res, {
    httpStatusCode: 200,
    success: true,
    message: 'Material deleted successfully',
    data: result,
  });
});

const uploadMaterial = catchAsync(async (req: Request, res: Response) => {
  const userId = (req as any).user.id; // From your auth middleware
  const file = req.file; // This is injected by Multer!
  if (!file) {
    throw new AppError(400, 'Please upload a valid file.');
  }

  const { courseId, title, description } = req.body;

  if (!title) {
    throw new AppError(400, 'Title is required.');
  }
  if (!courseId) {
    throw new AppError(400, 'Course ID is required.');
  }

  // Verify course ownership BEFORE uploading to Cloudinary so rejected requests don't orphan files
  await assertStaffCourseAccess(
    { id: userId, role: (req.user as any)?.role as string | undefined },
    courseId
  );

  const cloudinaryResult = await uploadFileToCloudinary(file.buffer, file.originalname, {
    isPrivate: true,
  });

  const payload = {
    title,
    description,
    fileUrl: cloudinaryResult.secure_url,
    cloudinaryPublicId: (cloudinaryResult as any).public_id,
  };

  let result;
  try {
    result = await StudyMaterialServices.uploadMaterial(userId, courseId, payload);
  } catch (error) {
    // Roll back Cloudinary upload if DB persistence fails
    if (payload.cloudinaryPublicId) {
      await deleteFileFromCloudinary(payload.cloudinaryPublicId, { isPrivate: true }).catch(
        (cleanupErr) => {
          console.warn('Failed to clean up orphaned Cloudinary material:', cleanupErr);
        }
      );
    }
    throw error;
  }

  res.status(201).json({
    success: true,
    message: 'Material uploaded successfully!',
    data: result,
  });
});

export const StudyMaterialControllers = {
  getMaterialsForCourse,
  deleteStudyMaterial,
  uploadMaterial,
};
