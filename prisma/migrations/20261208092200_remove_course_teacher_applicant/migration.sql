-- 1. Unassign any course linked to a missing, soft-deleted, or demoted teacher
UPDATE "Course" c
SET "teacherId" = NULL
WHERE c."teacherId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "Teacher" t
    INNER JOIN "User" u ON u.id = t."userId"
    WHERE t.id = c."teacherId"
      AND u."deletedAt" IS NULL
      AND u.role = 'TEACHER'
  );

-- 2. Drop the legacy teacherApplicantId foreign key and column from Course
ALTER TABLE "Course" DROP CONSTRAINT IF EXISTS "Course_teacherApplicantId_fkey";
ALTER TABLE "Course" DROP COLUMN IF EXISTS "teacherApplicantId";
