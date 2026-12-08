import { Course } from '@prisma/client';
import AppError from '../../errorHelpers/AppError.js';
import { IQueryParams, IQueryResult } from '../../interfaces/query.interface.js';
import { prisma } from '../../lib/prisma.js';
import { QueryBuilder } from '../../utils/queryBuilder.js';
import { assertStaffCourseAccess, CourseAccessUser } from '../../utils/assertCourseAccess.js';
import { assertActiveTeacher } from '../../utils/assertActiveTeacher.js';

const ACTIVE_TEACHER_INCLUDE = {
  teacher: {
    select: {
      id: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
          role: true,
          deletedAt: true,
        },
      },
    },
  },
} as const;

const sanitizeCourseTeacher = <T extends Record<string, any>>(course: T): T => {
  const teacher = course.teacher;
  if (!teacher || !teacher.user || teacher.user.deletedAt || teacher.user.role !== 'TEACHER') {
    return {
      ...course,
      teacherId: null,
      teacher: null,
    };
  }

  return {
    ...course,
    teacher: {
      id: teacher.id,
      user: {
        id: teacher.user.id,
        name: teacher.user.name,
        email: teacher.user.email,
        image: teacher.user.image,
      },
    },
  };
};

const createCourse = async (payload: {
  title: string;
  description?: string;
  courseFee: number;
  maxCapacity?: number;
  teacherId?: string | null;
}) => {
  let verifiedTeacherId: string | null = null;

  if (payload.teacherId) {
    const teacher = await assertActiveTeacher(payload.teacherId);
    verifiedTeacherId = teacher.id;
  }

  const result = await prisma.course.create({
    data: {
      title: payload.title,
      description: payload.description ?? null,
      courseFee: payload.courseFee,
      maxCapacity: payload.maxCapacity ?? 20,
      teacherId: verifiedTeacherId,
    },
    include: ACTIVE_TEACHER_INCLUDE,
  });

  return sanitizeCourseTeacher(result);
};

const getAllCourses = async (query: IQueryParams): Promise<IQueryResult<Course>> => {
  const { unassigned, ...restQuery } = query as Record<string, unknown>;

  const courseQuery = new QueryBuilder<Course>(prisma.course, restQuery as IQueryParams, {
    searchableFields: ['title', 'description'],
    filterableFields: ['courseFee', 'maxCapacity', 'teacherId'],
  });

  const result = await courseQuery
    .where({
      deletedAt: null,
      ...(unassigned === 'true' ? { teacherId: null } : {}),
    })
    .search()
    .filter()
    .sort()
    .paginate()
    .include(ACTIVE_TEACHER_INCLUDE)
    .execute();

  return {
    ...result,
    data: result.data.map((course) => sanitizeCourseTeacher(course as any)),
  };
};

const getCourseById = async (id: string): Promise<Course> => {
  const result = await prisma.course.findFirst({
    where: { id, deletedAt: null },
    include: ACTIVE_TEACHER_INCLUDE,
  });
  if (!result) {
    throw new AppError(404, 'Course not found');
  }
  return sanitizeCourseTeacher(result) as unknown as Course;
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
              role: true,
              deletedAt: true,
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

  const hasActiveTeacher =
    course.teacher?.user &&
    !course.teacher.user.deletedAt &&
    course.teacher.user.role === 'TEACHER';

  // Shape it clearly for the frontend/AI public path
  return {
    id: course.id,
    title: course.title,
    shortDescription: course.description ?? null,
    fee: course.courseFee,
    schedule: course.schedule ?? null,
    capacity: course.maxCapacity,
    teacherName: hasActiveTeacher ? course.teacher!.user.name : null,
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
    teacherId?: string | null;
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
    teacherId: string | null;
  }> = {};
  if (payload.title !== undefined) data.title = payload.title;
  if (payload.description !== undefined) data.description = payload.description;
  if (payload.courseFee !== undefined) data.courseFee = payload.courseFee;
  if (payload.maxCapacity !== undefined) data.maxCapacity = payload.maxCapacity;
  if (payload.teacherId !== undefined) {
    if (payload.teacherId === null) {
      data.teacherId = null;
    } else {
      const teacher = await assertActiveTeacher(payload.teacherId);
      data.teacherId = teacher.id;
    }
  }

  const result = await prisma.course.update({
    where: { id },
    data,
    include: ACTIVE_TEACHER_INCLUDE,
  });
  return sanitizeCourseTeacher(result) as unknown as Course;
};

const assignTeacherToCourse = async (courseId: string, teacherId: string | null) => {
  return await updateCourse(courseId, { teacherId });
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
  assignTeacherToCourse,
  deleteCourse,
};
