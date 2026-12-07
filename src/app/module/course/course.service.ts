import { Course } from '@prisma/client';
import AppError from '../../errorHelpers/AppError.js';
import { IQueryParams, IQueryResult } from '../../interfaces/query.interface.js';
import { prisma } from '../../lib/prisma.js';
import { QueryBuilder } from '../../utils/queryBuilder.js';
import { assertStaffCourseAccess, CourseAccessUser } from '../../utils/assertCourseAccess.js';

const createCourse = async (payload: {
  title: string;
  description?: string;
  courseFee: number;
  maxCapacity?: number;
  teacherApplicantId?: string;
}) => {
  let teacherId: string | null = null;
  let teacherApplicantId: string | null = null;

  if (payload.teacherApplicantId) {
    // 1. Find the original job application to get their email
    const application = await prisma.teacherApplication.findUnique({
      where: { id: payload.teacherApplicantId },
    });

    if (!application) {
      throw new AppError(404, 'Teacher application not found.');
    }

    // 2. Find the User account that was created when they were hired
    const user = await prisma.user.findUnique({
      where: { email: application.email },
    });

    if (!user) {
      throw new AppError(
        404,
        'User account for this teacher not found. Did the hiring process finish?'
      );
    }

    // 3. Find their official Teacher Profile connected to that User account
    const teacherProfile = await prisma.teacher.findUnique({
      where: { userId: user.id },
    });

    if (!teacherProfile) {
      throw new AppError(404, 'Teacher profile not found.');
    }

    teacherApplicantId = payload.teacherApplicantId;
    teacherId = teacherProfile.id;
  }

  // 4. Create the Course (with or without an assigned teacher)
  const result = await prisma.course.create({
    data: {
      title: payload.title,
      description: payload.description ?? null,
      courseFee: payload.courseFee,
      maxCapacity: payload.maxCapacity ?? 20,
      teacherApplicantId,
      teacherId,
    },
  });

  return result;
};

const getAllCourses = async (query: IQueryParams): Promise<IQueryResult<Course>> => {
  // 👉 2. Initialize the QueryBuilder
  const courseQuery = new QueryBuilder<Course>(prisma.course, query, {
    // What fields should the main search bar look at?
    searchableFields: ['title', 'description'],

    // What exact fields are users allowed to filter by?
    filterableFields: ['status', 'courseFee', 'maxCapacity'],
  });

  // 👉 3. Chain the methods and execute
  const result = await courseQuery
    .where({ deletedAt: null })
    .search()
    .filter()
    .sort()
    .paginate()
    .include({ teacherApplicant: { select: { name: true, email: true } } })
    .execute();

  return result; // This now returns { data: [...], meta: { page, limit, total } }
};

const getCourseById = async (id: string): Promise<Course> => {
  const result = await prisma.course.findFirst({
    where: { id, deletedAt: null },
  });
  if (!result) {
    throw new AppError(404, 'Course not found');
  }
  return result;
};

const getPublicSummary = async (courseId: string) => {
  // Return only non-sensitive, public metadata suitable for unauthenticated consumption
  const course = await prisma.course.findFirst({
    where: { id: courseId, deletedAt: null },
    select: {
      id: true,
      title: true,
      description: true,
      courseFee: true,
      schedule: true,
      maxCapacity: true,
      teacher: {
        select: {
          user: {
            select: {
              name: true,
            },
          },
        },
      },
      updatedAt: true,
    },
  });

  if (!course) {
    throw new AppError(404, 'Course not found');
  }

  // Shape it clearly for the frontend/AI public path
  return {
    id: course.id,
    title: course.title,
    shortDescription: course.description ?? null,
    fee: course.courseFee,
    schedule: course.schedule ?? null,
    capacity: course.maxCapacity,
    teacherName: course.teacher?.user?.name ?? null,
    lastUpdated: course.updatedAt,
  };
};

const updateCourse = async (
  id: string,
  payload: Partial<{
    title: string;
    description?: string;
    courseFee: number;
    maxCapacity?: number;
  }>
): Promise<Course> => {
  const existing = await prisma.course.findFirst({
    where: { id, deletedAt: null },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(404, 'Course not found');
  }

  const data: Partial<{
    title: string;
    description: string;
    courseFee: number;
    maxCapacity: number;
  }> = {};
  if (payload.title !== undefined) data.title = payload.title;
  if (payload.description !== undefined) data.description = payload.description;
  if (payload.courseFee !== undefined) data.courseFee = payload.courseFee;
  if (payload.maxCapacity !== undefined) data.maxCapacity = payload.maxCapacity;

  const result = await prisma.course.update({
    where: { id },
    data,
  });
  return result;
};

const deleteCourse = async (id: string): Promise<Course> => {
  const existing = await prisma.course.findFirst({
    where: { id, deletedAt: null },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(404, 'Course not found');
  }

  // SOFT DELETE: We update the deletedAt field instead of actually deleting the row
  const result = await prisma.course.update({
    where: { id },
    data: {
      deletedAt: new Date(),
    },
  });
  return result;
};

const getCourseRoster = async (authUser: CourseAccessUser, courseId: string) => {
  // 1. Security Check: Allow ADMIN for any course, TEACHER only for assigned active courses
  await assertStaffCourseAccess(authUser, courseId);

  // 2. The Deep Query: Get Enrollments + Student + User + Latest Report
  const enrollments = await prisma.enrollment.findMany({
    where: {
      courseId: courseId,
      status: 'ACTIVE', // Only fetch active students (based on your EnrollmentStatus enum)
    },
    include: {
      student: {
        include: {
          // A. Fetch the actual name from the Auth User table
          user: {
            select: {
              name: true,
              email: true,
            },
          },
          // B. Fetch ONLY the most recent weekly report for THIS specific course
          weeklyReports: {
            where: { courseId: courseId },
            orderBy: { createdAt: 'desc' }, // Newest first
            take: 1, // We only need the latest one to check the status!
          },
        },
      },
    },
  });

  // 3. Transform the data into a perfectly flat array for the Frontend
  const formattedRoster = enrollments.map((enrollment: (typeof enrollments)[0]) => {
    const latestReport = enrollment.student.weeklyReports[0];

    // Logic to determine if a report is "Pending"
    // Let's say if there is NO report, or the last report was more than 7 days ago
    let lastReportStatus = 'Pending';

    if (latestReport) {
      const oneWeekAgo = new Date();
      oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);

      if (latestReport.createdAt >= oneWeekAgo) {
        // If they had a report this week, show the date!
        lastReportStatus = latestReport.createdAt.toLocaleDateString();
      }
    }

    return {
      enrollmentId: enrollment.id,
      studentId: enrollment.student.id,
      name: enrollment.student.user.name || 'Unknown Student',
      status: enrollment.status,
      lastReport: lastReportStatus,
      // You can also pass the full report object if you need it for an "Edit" button later
      reportId: latestReport ? latestReport.id : null,
    };
  });

  return formattedRoster;
};

export const CourseServices = {
  createCourse,
  getAllCourses,
  getCourseById,
  getPublicSummary,
  getCourseRoster,
  updateCourse,
  deleteCourse,
};
