import AppError from '../../errorHelpers/AppError.js';
import { prisma } from '../../lib/prisma.js';
import { assertStaffCourseAccess, CourseAccessUser } from '../../utils/assertCourseAccess.js';

// 1. Teacher creates a report
const createWeeklyReport = async (authUser: CourseAccessUser, payload: any) => {
  // A. Verify course exists and this teacher is assigned to it (ADMIN allowed for any existing course)
  const { course, teacher } = await assertStaffCourseAccess(authUser, payload.courseId);

  const reportTeacherId = teacher?.id ?? course.teacherId;
  if (!reportTeacherId) {
    throw new AppError(400, 'Cannot create a report for a course without an assigned teacher.');
  }

  // B. Verify the student is actively enrolled in this course
  const isEnrolled = await prisma.enrollment.findUnique({
    where: { studentId_courseId: { studentId: payload.studentId, courseId: payload.courseId } },
  });

  if (!isEnrolled || isEnrolled.status !== 'ACTIVE') {
    throw new AppError(
      400,
      'Cannot create a report for a student not actively enrolled in this course.'
    );
  }

  // C. Create the report with explicitly mapped fields
  const result = await prisma.weeklyReport.create({
    data: {
      studentId: payload.studentId,
      courseId: payload.courseId,
      weekStartDate: new Date(payload.weekStartDate),
      daysPresent: payload.daysPresent,
      daysAbsent: payload.daysAbsent,
      examScore: payload.examScore ?? null,
      behaviorStatus: payload.behaviorStatus ?? 'NORMAL',
      teacherComments: payload.teacherComments ?? null,
      teacherId: reportTeacherId,
    },
  });
  return result;
};

// 2. Student views their own reports
const getMyReports = async (authUserId: string) => {
  // A. Find the Student's profile ID
  const studentProfile = await prisma.student.findUnique({ where: { userId: authUserId } });
  if (!studentProfile)
    throw new AppError(404, 'Student profile not found. Please complete onboarding.');

  // B. Fetch reports belonging ONLY to this student profile
  return await prisma.weeklyReport.findMany({
    where: { studentId: studentProfile.id },
    include: {
      course: { select: { title: true } },
      teacher: { include: { user: { select: { name: true } } } }, // Gets the teacher's name
    },
    orderBy: { weekStartDate: 'desc' },
  });
};

// 3. Teacher/Admin views reports for a course
const getCourseReports = async (courseId: string, authUser: CourseAccessUser) => {
  await assertStaffCourseAccess(authUser, courseId);

  return await prisma.weeklyReport.findMany({
    where: { courseId },
    include: {
      student: {
        select: {
          id: true,
          user: { select: { name: true } },
        },
      },
    },
    orderBy: { weekStartDate: 'desc' },
  });
};

export const WeeklyReportServices = {
  createWeeklyReport,
  getMyReports,
  getCourseReports,
};
