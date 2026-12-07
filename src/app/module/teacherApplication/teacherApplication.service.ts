import { randomInt, randomUUID } from 'crypto';
import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import bcrypt from 'bcryptjs';

const generateSecureTempPassword = (length = 16): string => {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*';
  const all = upper + lower + digits + symbols;

  const chars = [
    upper[randomInt(upper.length)]!,
    lower[randomInt(lower.length)]!,
    digits[randomInt(digits.length)]!,
    symbols[randomInt(symbols.length)]!,
  ];

  for (let i = chars.length; i < length; i++) {
    chars.push(all[randomInt(all.length)]!);
  }

  // Fisher-Yates shuffle using crypto.randomInt
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }

  return chars.join('');
};

// 1. PUBLIC: Submit a new application
const submitApplication = async (payload: any) => {
  // Prevent duplicate applications from the same email
  const existing = await prisma.teacherApplication.findUnique({
    where: { email: payload.email },
  });

  if (existing) {
    throw new AppError(400, 'An application with this email has already been submitted.');
  }

  const result = await prisma.teacherApplication.create({
    data: {
      name: payload.name,
      email: payload.email,
      phone: payload.phone,
      specialty: payload.specialty,
      experience: payload.experience,
      status: 'PENDING',
      resumeLink: payload.resumeLink,
      message: payload.message, // Defaults to pending so the Admin can review it!
    },
  });
  return result;
};

// 2. ADMIN: View all applications (You can add filters here later!)
const getAllApplications = async () => {
  return await prisma.teacherApplication.findMany({
    orderBy: { createdAt: 'desc' }, // Newest first
  });
};
const getApplicationById = async (id: string) => {
  return await prisma.teacherApplication.findFirst({
    where: { id },
    select: { status: true },
  });
};

// 3. ADMIN: Change status to PENDING, REVIEWED, or REJECTED (HIRED must go through hireApplicant)
const updateApplicationStatus = async (
  id: string,
  status: 'PENDING' | 'REVIEWED' | 'REJECTED'
) => {
  if ((status as string) === 'HIRED') {
    throw new AppError(400, 'Use the hire endpoint to mark an applicant as HIRED.');
  }

  // Ensure the application actually exists and has not already been hired
  const application = await prisma.teacherApplication.findUnique({ where: { id } });
  if (!application) throw new AppError(404, 'Application not found');
  if (application.status === 'HIRED') {
    throw new AppError(400, 'Cannot change status of an already hired applicant.');
  }

  const result = await prisma.teacherApplication.update({
    where: { id },
    data: { status },
  });
  return result;
};

const hireApplicant = async (applicationId: string, payload: { salary: number; bio?: string }) => {
  return await prisma.$transaction(async (tx) => {
    // 1. Verify the application exists and atomically claim HIRED status to prevent double-hire races
    const application = await tx.teacherApplication.findUnique({ where: { id: applicationId } });
    if (!application) throw new AppError(404, 'Application not found');
    if (application.status === 'HIRED')
      throw new AppError(400, 'This applicant has already been hired!');

    const claimed = await tx.teacherApplication.updateMany({
      where: { id: applicationId, status: { not: 'HIRED' } },
      data: { status: 'HIRED' },
    });
    if (claimed.count === 0) {
      throw new AppError(409, 'This applicant was already hired.');
    }

    // Prevent duplicate user crash if this email already has an account
    const existingUser = await tx.user.findUnique({ where: { email: application.email } });
    if (existingUser) {
      throw new AppError(409, 'A user account with this email already exists.');
    }

    // 2. Generate a unique, cryptographically random temporary password
    const tempPassword = generateSecureTempPassword(16);
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(tempPassword, saltRounds);
    // 3. Create the Base User (Authentication)
    const newUser = await tx.user.create({
      data: {
        name: application.name,
        email: application.email,
        role: 'TEACHER', // Strictly locked to Teacher
      },
    });
    await tx.account.create({
      data: {
        id: randomUUID(),
        userId: newUser.id,
        accountId: application.email,
        password: hashedPassword,
        providerId: 'credential',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    // 4. Create the Official Teacher Profile
    const newTeacherProfile = await tx.teacher.create({
      data: {
        userId: newUser.id,
        salary: payload.salary,
        bio: payload.bio || `Specialist in ${application.specialty}`,
        certifications: application.specialty,
      },
    });

    // Return the data so the Admin dashboard can show the temporary password to you
    return {
      teacherName: newUser.name,
      email: newUser.email,
      temporaryPassword: tempPassword,
      requiresPasswordReset: true,
      profile: newTeacherProfile,
    };
  });
};

export const TeacherApplicationServices = {
  submitApplication,
  getAllApplications,
  getApplicationById,
  updateApplicationStatus,
  hireApplicant,
};
