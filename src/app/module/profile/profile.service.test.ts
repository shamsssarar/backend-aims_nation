import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import {
  deleteFileFromCloudinary,
  uploadFileToCloudinary,
} from '../../utils/cloudinary.js';
import { ProfileServices } from './profile.service.js';

type AnyFn = (...args: any[]) => any;
type MockFn = jest.Mock<AnyFn>;

jest.mock('../../utils/cloudinary.js', () => ({
  uploadFileToCloudinary: jest.fn(),
  deleteFileFromCloudinary: jest.fn(),
}));

jest.mock('../../lib/prisma.js', () => ({
  prisma: {
    user: { findUnique: jest.fn(), update: jest.fn() },
    student: { findUnique: jest.fn(), upsert: jest.fn() },
  },
}));

const db = prisma as unknown as {
  user: { findUnique: MockFn; update: MockFn };
  student: { findUnique: MockFn; upsert: MockFn };
};

const uploadMock = uploadFileToCloudinary as unknown as MockFn;
const deleteMock = deleteFileFromCloudinary as unknown as MockFn;

beforeEach(() => {
  [
    db.user.findUnique,
    db.user.update,
    db.student.findUnique,
    db.student.upsert,
    uploadMock,
    deleteMock,
  ].forEach((fn) => fn.mockReset());
  deleteMock.mockResolvedValue({ result: 'ok' });
});

describe('ProfileServices.createStudentProfile (M4)', () => {
  it('completes onboarding via upsert when signup hook already created a blank placeholder', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'user_1', role: 'STUDENT' });
    db.student.findUnique.mockResolvedValue({ id: 'stu_1', userId: 'user_1', schoolGrade: null });
    db.student.upsert.mockResolvedValue({
      id: 'stu_1',
      userId: 'user_1',
      schoolGrade: 'Grade 10',
      contactNo: '01711111111',
    });

    const result = await ProfileServices.createStudentProfile('user_1', {
      schoolGrade: 'Grade 10',
      contactNo: '01711111111',
      address: 'Dhaka',
    });

    expect(result.schoolGrade).toBe('Grade 10');
    expect(db.student.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user_1' },
        update: expect.objectContaining({ schoolGrade: 'Grade 10', contactNo: '01711111111' }),
      })
    );
  });

  it('rejects with 400 when onboarding was already completed (schoolGrade is already set)', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'user_1', role: 'STUDENT' });
    db.student.findUnique.mockResolvedValue({
      id: 'stu_1',
      userId: 'user_1',
      schoolGrade: 'Grade 10',
    });

    await expect(
      ProfileServices.createStudentProfile('user_1', { schoolGrade: 'Grade 11' })
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 400,
      message: 'You have already completed your profile setup.',
    });

    expect(db.student.upsert).not.toHaveBeenCalled();
  });

  it('rejects non-STUDENT accounts with 403', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'teacher_1', role: 'TEACHER' });

    await expect(
      ProfileServices.createStudentProfile('teacher_1', { schoolGrade: 'Grade 10' })
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 403,
    });
  });
});

describe('ProfileServices.updateProfileImage (M11)', () => {
  it('rolls back the newly uploaded Cloudinary asset if prisma.user.update fails', async () => {
    db.user.findUnique.mockResolvedValue({ image: null });
    uploadMock.mockResolvedValue({
      secure_url: 'https://res.cloudinary.com/demo/image/upload/v1/aims_nation_materials/images/new.png',
      public_id: 'aims_nation_materials/images/new',
    });
    db.user.update.mockRejectedValue(new Error('DB failure'));

    await expect(
      ProfileServices.updateProfileImage('user_1', {
        buffer: Buffer.from('img'),
        originalname: 'avatar.png',
      })
    ).rejects.toThrow('DB failure');

    expect(deleteMock).toHaveBeenCalledWith('aims_nation_materials/images/new');
  });

  it('deletes the previous Cloudinary avatar after a successful update', async () => {
    db.user.findUnique.mockResolvedValue({
      image:
        'https://res.cloudinary.com/demo/image/upload/v123/aims_nation_materials/images/old-avatar.png',
    });
    uploadMock.mockResolvedValue({
      secure_url:
        'https://res.cloudinary.com/demo/image/upload/v124/aims_nation_materials/images/new-avatar.png',
      public_id: 'aims_nation_materials/images/new-avatar',
    });
    db.user.update.mockResolvedValue({
      id: 'user_1',
      name: 'Alice',
      image:
        'https://res.cloudinary.com/demo/image/upload/v124/aims_nation_materials/images/new-avatar.png',
    });

    await ProfileServices.updateProfileImage('user_1', {
      buffer: Buffer.from('img'),
      originalname: 'new-avatar.png',
    });

    expect(deleteMock).toHaveBeenCalledWith('aims_nation_materials/images/old-avatar');
  });
});
