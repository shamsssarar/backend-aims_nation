import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import {
  deleteFileFromCloudinary,
  uploadFileToCloudinary,
} from '../../utils/cloudinary.js';

const extractCloudinaryPublicId = (url?: string | null): string | null => {
  if (!url) return null;
  const match = url.match(/\/upload\/(?:v\d+\/)?(aims_nation_materials\/.+?)(?:\.[a-z0-9]+)?(?:\?.*)?$/i);
  return match?.[1] ?? null;
};

const createStudentProfile = async (userId: string, payload: any) => {
  // 1. Verify the User exists and is actually a STUDENT
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError(404, 'User not found');
  if (user.role !== 'STUDENT')
    throw new AppError(403, 'Only students can create a student profile');

  // 2. Reject only if onboarding was already completed (ignore blank signup placeholder)
  const existingProfile = await prisma.student.findUnique({
    where: { userId },
  });
  if (existingProfile?.schoolGrade) {
    throw new AppError(400, 'You have already completed your profile setup.');
  }

  const profileData = {
    contactNo: payload.contactNo ?? null,
    schoolGrade: payload.schoolGrade,
    address: payload.address ?? null,
    dateOfBirth: payload.dateOfBirth ? new Date(payload.dateOfBirth) : null,
  };

  // 3. Upsert the 1-to-1 Profile Link (completes the signup placeholder or creates if missing)
  const result = await prisma.student.upsert({
    where: { userId },
    create: {
      userId,
      ...profileData,
    },
    update: profileData,
    // Include the base user data so the frontend gets the full picture back
    include: {
      user: { select: { id: true, name: true, email: true } },
    },
  });

  return result;
};

// A helper service to fetch the full profile when they log in
const getMyProfile = async (userId: string, role: string) => {
  if (role === 'STUDENT') {
    return await prisma.student.findUnique({
      where: { userId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            emailVerified: true,
            image: true,
            role: true,
          },
        },
        enrollments: {
          where: { status: 'ACTIVE' },
          include: {
            course: { select: { title: true, description: true } }, // Assuming you have a progress relation
          },
          take: 5, // Only load the 5 most recent to keep the payload light
        },
      },
    });
  } else if (role === 'TEACHER') {
    return await prisma.teacher.findUnique({
      where: { userId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            emailVerified: true,
            image: true,
            role: true,
          },
        },
        // ✅ RIGHT: Put _count inside the select!
        courses: {
          where: { deletedAt: null },
          select: {
            title: true,
            description: true,
            _count: {
              select: {
                enrollments: { where: { status: 'ACTIVE' } },
              },
            },
          },
        }, // Assuming you have a progress relation
      },
    });
  } else if (role === 'ADMIN') {
    return await prisma.admin.findUnique({
      where: { userId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            emailVerified: true,
            image: true,
            role: true,
          },
        },
      },
    });
  }
  throw new AppError(400, 'Invalid user role');
};

const updateProfileImage = async (userId: string, file: any) => {
  // 1. Capture previous avatar URL so we can clean it up after DB update succeeds
  const existingUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { image: true },
  });

  // 2. Upload new avatar to Cloudinary
  const uploadedImage = await uploadFileToCloudinary(file.buffer, file.originalname);

  // 3. Update the user in Prisma; roll back the new upload if DB write fails
  let updatedUser;
  try {
    updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        image: uploadedImage.secure_url,
      },
      select: {
        id: true,
        name: true,
        image: true,
      },
    });
  } catch (error) {
    if (uploadedImage.public_id) {
      await deleteFileFromCloudinary(uploadedImage.public_id).catch((cleanupErr) => {
        console.warn('Failed to clean up orphaned profile image:', cleanupErr);
      });
    }
    throw error;
  }

  // 4. Best-effort cleanup of replaced Cloudinary avatar
  const oldPublicId = extractCloudinaryPublicId(existingUser?.image);
  if (oldPublicId && oldPublicId !== uploadedImage.public_id) {
    await deleteFileFromCloudinary(oldPublicId).catch((cleanupErr) => {
      console.warn('Failed to delete previous profile image from Cloudinary:', cleanupErr);
    });
  }

  return updatedUser;
};

export const ProfileServices = {
  createStudentProfile,
  getMyProfile,
  updateProfileImage,
};
