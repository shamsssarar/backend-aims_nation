import { Enrollment } from '@prisma/client';
import AppError from '../../errorHelpers/AppError.js';
// import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { randomUUID } from 'crypto';
import { IQueryParams, IQueryResult } from '../../interfaces/query.interface.js';
import { QueryBuilder } from '../../utils/queryBuilder.js';
import { assertStaffCourseAccess, CourseAccessUser } from '../../utils/assertCourseAccess.js';
import { assertCourseHasCapacity } from '../../utils/assertCourseCapacity.js';

const createEnrollment = async (payload: {
  studentId: string;
  courseId: string;
  waiveFee?: boolean;
  paymentMethod?: string;
}) => {
  const { studentId, courseId, waiveFee, paymentMethod } = payload;

  // Execute all checks and writes atomically inside a single transaction (no check-then-act race)
  const result = await prisma.$transaction(async (tx) => {
    const student = await tx.student.findUnique({
      where: { id: studentId },
      select: { id: true },
    });
    if (!student) {
      throw new AppError(404, 'Student not found.');
    }

    const course = await tx.course.findFirst({
      where: { id: courseId, deletedAt: null },
    });
    if (!course) {
      throw new AppError(404, 'Course not found.');
    }

    const existingEnrollment = await tx.enrollment.findUnique({
      where: {
        studentId_courseId: { studentId, courseId },
      },
    });

    if (existingEnrollment && existingEnrollment.status === 'ACTIVE') {
      throw new AppError(400, 'Student is already enrolled in this course.');
    }

    // Lock the course row and enforce maxCapacity atomically before occupying a seat
    await assertCourseHasCapacity(tx, courseId, { lockRow: true });

    // Handle financial ledger cleanly without inflating revenue on complimentary enrollments
    const existingInvoice = await tx.invoice.findFirst({
      where: { studentId, courseId, status: 'PENDING' },
    });

    if (waiveFee) {
      if (existingInvoice) {
        await tx.invoice.update({
          where: { id: existingInvoice.id },
          data: { status: 'CANCELLED' },
        });
      }
      await tx.invoice.create({
        data: {
          transactionId: randomUUID(),
          studentId,
          courseId,
          amount: 0,
          paymentMethod: 'MANUAL_WAIVED',
          status: 'PAID',
          paymentDate: new Date(),
        },
      });
    } else if (existingInvoice) {
      await tx.invoice.update({
        where: { id: existingInvoice.id },
        data: {
          status: 'PAID',
          paymentDate: new Date(),
          paymentMethod: existingInvoice.paymentMethod || paymentMethod || 'MANUAL_ADMIN',
        },
      });
    } else {
      // Only record courseFee revenue when a real paymentMethod (e.g., CASH) was explicitly collected
      await tx.invoice.create({
        data: {
          transactionId: randomUUID(),
          studentId,
          courseId,
          amount: paymentMethod ? course.courseFee : 0,
          paymentMethod: paymentMethod || 'MANUAL_ADMIN',
          status: 'PAID',
          paymentDate: new Date(),
        },
      });
    }

    const enrollmentInclude = {
      student: {
        select: {
          id: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
      },
      course: { select: { title: true, courseFee: true } },
    };

    if (existingEnrollment) {
      return await tx.enrollment.update({
        where: { id: existingEnrollment.id },
        data: { status: 'ACTIVE' },
        include: enrollmentInclude,
      });
    }

    return await tx.enrollment.create({
      data: {
        studentId,
        courseId,
        status: 'ACTIVE',
      },
      include: enrollmentInclude,
    });
  });

  return result;
};

const getAllEnrollments = async (
  query: IQueryParams,
  authUser: CourseAccessUser
): Promise<IQueryResult<Enrollment>> => {
  const role = authUser.role?.toUpperCase();

  // 1. Initialize Builder
  const enrollmentQuery = new QueryBuilder<Enrollment>(prisma.enrollment, query, {
    // Search by course title or the student's actual user name/email!
    searchableFields: ['course.title', 'student.user.name', 'student.user.email'],
    // This allows the frontend to dynamically pass ?studentId=XYZ or ?status=ACTIVE
    filterableFields: ['studentId', 'courseId', 'status'],
  });

  if (role === 'TEACHER') {
    const teacher = await prisma.teacher.findUnique({
      where: { userId: authUser.id },
      select: { id: true },
    });
    if (!teacher) {
      throw new AppError(403, 'Teacher profile not found.');
    }
    enrollmentQuery.where({ course: { teacherId: teacher.id } });
  } else if (role !== 'ADMIN') {
    throw new AppError(403, 'You do not have permission to view enrollments.');
  }

  // 2. Chain and Execute
  const result = await enrollmentQuery
    .search()
    .filter()
    .sort('enrollmentDate')
    .paginate()
    .include({
      student: {
        select: {
          id: true,
          contactNo: true,
          schoolGrade: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
      },
      course: {
        select: {
          id: true,
          title: true,
          courseFee: true,
          teacherId: true,
        },
      },
    })
    .execute();

  return result;
};

const getMyEnrollments = async (authUserId: string) => {
  // 👉 1. THE FIX: Find the actual Student Profile using the Auth User ID
  const studentProfile = await prisma.student.findUnique({
    where: { userId: authUserId },
  });

  if (!studentProfile) {
    throw new AppError(404, 'Student profile not found.');
  }

  const studentId = studentProfile.id;

  const result = await prisma.enrollment.findMany({
    where: {
      studentId: studentId,
      status: 'ACTIVE', // You might only want to show active courses
    },
    include: {
      course: true, // Pulls in the Course title, description, and fee
    },
    orderBy: {
      enrollmentDate: 'desc',
    },
  });
  return result;
};

const getCourseEnrollments = async (courseId: string, authUser: CourseAccessUser) => {
  await assertStaffCourseAccess(authUser, courseId);

  const result = await prisma.enrollment.findMany({
    where: {
      courseId: courseId,
      status: 'ACTIVE',
    },
    include: {
      student: {
        select: {
          id: true,
          contactNo: true,
          schoolGrade: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
      },
    },
    orderBy: {
      enrollmentDate: 'desc',
    },
  });
  return result;
};

// const updateEnrollment = async (
//   id: string,
//   payload: Partial<{ status: 'ACTIVE' | 'DROPPED' | 'COMPLETED' }>
// ): Promise<EnrollmentModel> => {
//   const result = await prisma.enrollment.update({
//     where: { id },
//     data: payload,
//   });
//   return result;
// };

// const deleteEnrollment = async (id: string): Promise<EnrollmentModel> => {
//   const result = await prisma.enrollment.delete({
//     where: { id },
//   });
//   return result;
// };

export const EnrollmentServices = {
  createEnrollment,
  getAllEnrollments,
  getMyEnrollments,
  getCourseEnrollments,
  //   getEnrollmentById,
  //   updateEnrollment,
  //   deleteEnrollment,
};
