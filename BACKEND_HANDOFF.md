# AiMS Nation Backend — Frontend Integration & Handoff Guide

> **Audience:** Frontend developers & frontend coding agents integrating with `aims_nation-backend`.
> **Status:** All Critical (`C1–C6`), High (`H1–H9`), and Medium (`M1–M11`) security and data-integrity fixes are implemented, type-checked (`tsc --noEmit`), and covered by 46 passing Jest unit tests.
> **Base API Prefix:** `/api/v1` (Auth endpoints live under `/api/auth/*` via `better-auth`).

---

## 1. Overview of Changes (What Changed & Why It Matters to Frontend)

| Category | Fix IDs | What Changed | Frontend Impact |
|---|---|---|---|
| **Auth & Roles** | `C1`, `C2`, `H9` | `role` is locked (`input: false`) on sign-up and `update-user`. All `/api/v1/user/*` routes require `ADMIN`. Soft-deleted users (`deletedAt != null`) are blocked on login (`403`) and active sessions (`401`). Google OAuth is enabled only when credentials are configured. | Never send `role` in sign-up/profile-update forms. Use `PATCH /api/v1/user/:id/role` for admin role changes. Handle `401`/`403` on deactivated accounts by signing out and redirecting to login. |
| **CSRF & Request Format** | `C5` | Global `application/x-www-form-urlencoded` body parsing was removed (scoped only to SSLCommerz callbacks). State-changing `/api/v1/*` requests validate `Origin`/`Referer` against `FRONTEND_URL`. | Always send `Content-Type: application/json` (or `multipart/form-data` for file uploads) with `credentials: 'include'`. Never submit raw HTML forms to `/api/v1/*`. |
| **Payments & Capacity** | `C3`, `C4`, `M1`, `M5`, `M6` | SSLCommerz callbacks & IPN verify `val_id`, `tran_id`, `amount`, and `BDT` currency against SSLCommerz's Validation API. Only `PENDING → PAID/FAILED/CANCELLED` transitions are allowed. `Course.maxCapacity` is enforced at checkout and inside enrollment transactions (`409` when full). Stale abandoned SSLCommerz `PENDING` invoices are auto-cancelled on retry. | Handle `409 Conflict` ("Course has reached maximum capacity.") on checkout/enroll buttons. Redirect targets after SSLCommerz now come from `FRONTEND_URL`. |
| **Course & Resource Access Control** | `H1`, `H2`, `H3`, `M3`, `M9` | Teachers can only view/grade/manage courses assigned to them (`403` otherwise). Students can only edit their own student record (`403` otherwise). `GET /api/v1/enrollments` now works properly for `ADMIN` and `TEACHER` (including `searchTerm`). `GET /api/v1/courses/:courseId/roster` now works for `ADMIN` too. | Surface `403 Forbidden` cleanly. Teachers no longer see other teachers' courses/rosters/reports/materials. |
| **Uploads & Paid Materials** | `C6`, `H7`, `M11` | Multer enforces strict file-size, count (`1`), MIME, and extension allowlists (SVG/HTML/executables blocked). Study materials are stored as `authenticated` (private) Cloudinary assets and returned as **15-minute signed URLs**. | Validate file types/sizes client-side before upload. **Do not permanently cache material `fileUrl`s** — re-fetch `GET /api/v1/materials/:courseId` if a link expires. |
| **Soft-Deleted Courses & Onboarding** | `M2`, `M4`, `M7`, `M8` | Soft-deleted courses are hidden from listings/lookups/checkout (`404`). Student onboarding (`POST /profiles/setup-student`) is unblocked via `upsert`. Manual admin enrollment (`POST /enrollments`) supports `waiveFee` / `paymentMethod` without inflating revenue. Career status updates can no longer set `'HIRED'` directly. | Remove `'HIRED'` as a selectable option from the application status dropdown (use the dedicated Hire button/endpoint). |
| **Validation, Errors & PII** | `H4`, `H5`, `H6`, `H8`, `M10` | Raw `err` object removed from error responses. Prisma & Multer errors return clean `400`/`404`/`409`. Hired teachers receive a unique 16-char cryptographic `temporaryPassword` (response sets `Cache-Control: no-store`). Over-exposed `user: true` rows and student emails in course reports were trimmed. | Parse `error.message` and `error.errorSources` (never `error.err`). Update course-report tables so they don't expect `student.user.email`. |

---

## 2. Updated API Contracts

### Global Requirements
- **Auth:** Session cookie via `better-auth` (`fetch(url, { credentials: 'include' })`).
- **Headers:** `Content-Type: application/json` for JSON endpoints; `multipart/form-data` for file uploads.
- **Standard Success Envelope:**
  ```json
  {
    "success": true,
    "message": "Human-readable message",
    "data": {},
    "meta": { "page": 1, "limit": 10, "total": 42, "totalPages": 5 }
  }
  ```
  *(Note: `meta` is present on paginated endpoints.)*

---

### A. Users (`/api/v1/user`) — **Breaking: Now `ADMIN`-Only**
All endpoints require `checkAuth(['ADMIN'])`. Validation schemas now expect flat JSON bodies (no `{ body: ... }` wrapper).

| Method & Path | Auth | Request Body | Notes / Breaking Changes |
|---|---|---|---|
| `POST /api/v1/user` | `ADMIN` | `{ name: string, email: string }` | Creates base user. |
| `GET /api/v1/user` | `ADMIN` | — | Lists all users. |
| `GET /api/v1/user/:id` | `ADMIN` | — | Returns single user. |
| `PATCH /api/v1/user/:id` | `ADMIN` | `{ name?: string, email?: string }` | Whitelisted to `name` and `email` only (cannot modify `role`). |
| `PATCH /api/v1/user/:id/role` | `ADMIN` | `{ role: "ADMIN" \| "TEACHER" \| "STUDENT" }` | **NEW.** Dedicated role-change endpoint. Blocks self-demotion (`400`). Demoting a `TEACHER` automatically unassigns all their courses (`Course.teacherId = null`). |
| `DELETE /api/v1/user/:id` | `ADMIN` | — | **Soft-deletes** the user (`deletedAt`), revokes all active sessions, and unassigns all their courses if they are a teacher (preserves academic history). |

---

### B. Profiles & Onboarding (`/api/v1/profiles`)

| Method & Path | Auth | Request Payload | Notes / Changes |
|---|---|---|---|
| `POST /api/v1/profiles/setup-student` | `STUDENT` | `{ schoolGrade: string (1..50), contactNo?: string (max 15), address?: string (max 300), dateOfBirth?: string }` | **Fixed (`M4`).** Upserts over the blank signup placeholder. Returns `400` only if `schoolGrade` is already set. |
| `GET /api/v1/profiles/me` | `STUDENT`, `TEACHER`, `ADMIN` | — | `ADMIN` now returns the same trimmed `user` fields (`id`, `name`, `email`, `emailVerified`, `image`, `role`). `TEACHER` `courses` exclude soft-deleted courses and count only `ACTIVE` enrollments. |
| `PATCH /api/v1/profiles/me/image` | `STUDENT`, `TEACHER`, `ADMIN` | `multipart/form-data` — field name: **`image`** | **Max 5 MB**, `1` file, allowed: `.jpg`, `.jpeg`, `.png`, `.webp` (`image/jpeg`, `image/png`, `image/webp`). SVG blocked. Automatically deletes previous Cloudinary avatar. |

---

### C. Courses (`/api/v1/courses`)

| Method & Path | Auth | Request Payload | Notes / Changes |
|---|---|---|---|
| `GET /api/v1/courses` | Public | Query: `searchTerm`, `courseFee`, `maxCapacity`, `teacherId`, **`unassigned=true`**, `page`, `limit`, `sortBy`, `sortOrder` | Excludes soft-deleted courses (`deletedAt: null`). Pass `?unassigned=true` to list only courses with `teacherId: null`. **Breaking:** Returns `course.teacher` (`{ id, user: { id, name, email, image } } \| null`) instead of `course.teacherApplicant`. Departed/inactive teachers always resolve to `null`. |
| `GET /api/v1/courses/:id` | Public | — | **Breaking:** Returns `404` if missing or soft-deleted, and includes active `course.teacher` (`null` if unassigned/inactive). |
| `GET /api/v1/courses/:courseId/public-summary` | Public | — | Returns public non-sensitive summary (`404` if soft-deleted); `teacherName` is `null` if no active teacher is assigned. |
| `POST /api/v1/courses` | `ADMIN` | `{ title: string (3..200), description?: string (max 5000), courseFee: int >= 0, maxCapacity?: int (1..500), teacherId?: string \| null }` | **Breaking:** Uses **`teacherId`** (accepts `teacher.id` or `teacher.userId` from `GET /api/v1/teachers`) instead of `teacherApplicantId`. Empty string `""` / `null` / omitted creates an unassigned course; rejects inactive/departed teachers (`404`). |
| `PATCH /api/v1/courses/:id/assign-teacher` | `ADMIN` | `{ teacherId: string \| null }` | **NEW.** Dedicated endpoint to assign an active teacher to a course (`teacherId`), reassign, or unassign (`teacherId: null` or `""`). |
| `PATCH /api/v1/courses/:id` | `ADMIN` | `{ title?, description?, courseFee?, maxCapacity?, teacherId?: string \| null }` | `courseFee` is optional; pass `teacherId` to reassign to an active teacher or `teacherId: null` to unassign. Returns `404` if soft-deleted. |
| `DELETE /api/v1/courses/:id` | `ADMIN` | — | Soft-deletes course (`404` if already deleted). |
| `GET /api/v1/courses/:courseId/roster` | `ADMIN`, `TEACHER` | — | **Fixed (`M9`):** Now works for `ADMIN` (previously threw `404`). `TEACHER` restricted to assigned active courses (`403` otherwise). |

---

### D. Enrollments (`/api/v1/enrollments`)

| Method & Path | Auth | Request Payload / Response Changes |
|---|---|---|
| `POST /api/v1/enrollments` | `ADMIN` | **Body:** `{ studentId: string, courseId: string, waiveFee?: boolean, paymentMethod?: string (max 50) }` *(new optional fields)*.<br>**Behavior:** Enforces `maxCapacity` (`409` if full), reactivates `DROPPED` enrollments. Revenue is only recorded if `paymentMethod` is explicitly supplied (otherwise `amount: 0` with `MANUAL_ADMIN`; `waiveFee: true` cancels pending invoices and logs `MANUAL_WAIVED`).<br>**Response `student.user`:** `{ id, name, email, image }` *(trimmed)*. |
| `GET /api/v1/enrollments` | `ADMIN`, `TEACHER` | **Fixed (`M3`):** `ADMIN` sees all enrollments; `TEACHER` sees only enrollments in their assigned courses. Supports `searchTerm` (course title, student name/email), `studentId`, `courseId`, `status`, `page`, `limit`, `sortBy` (defaults to `enrollmentDate desc`). |
| `GET /api/v1/enrollments/my-courses` | `STUDENT` | Returns logged-in student's `ACTIVE` enrollments. |
| `GET /api/v1/enrollments/course-roster/:courseId` | `ADMIN`, `TEACHER` | `TEACHER` restricted to assigned active courses (`403` otherwise).<br>**Breaking (`H1`/`H8`):** `student` narrowed to `{ id, contactNo, schoolGrade, user: { id, name, email, image } }`. |

---

### E. Payments (`/api/v1/payments`)

| Method & Path | Auth | Request Payload / Response Changes |
|---|---|---|
| `POST /api/v1/payments/init` | `STUDENT` | **Body:** `{ courseId: string }` *(validated)*.<br>**Response:** `{ url: string }` (SSLCommerz `GatewayPageURL`).<br>**Guards:** `404` if course deleted; `400` if already enrolled or manual `PENDING` payment exists; `409` if course at `maxCapacity`. Cancels prior abandoned SSLCommerz `PENDING` invoices automatically. |
| `POST /api/v1/payments/buy` | `STUDENT` | **Body:** `{ courseId: string, transactionId: string, paymentMethod?: string }`.<br>**Guards:** Checks `deletedAt: null` (`404`) and `maxCapacity` (`409`). |
| `GET /api/v1/payments/my-payments` | `STUDENT` | Returns logged-in student's invoices. |
| `GET /api/v1/payments` | `ADMIN` | **Breaking (`H8`):** `student` narrowed to `{ id, user: { id, name, email, image } }` (no `role`, `emailVerified`, or `deletedAt`). |
| `PATCH /api/v1/payments/:id/confirm` | `ADMIN` | **Guards (`M5`):** Only `PENDING → PAID` allowed (`400` if already `PAID`/`FAILED`/`CANCELLED`; `409` on concurrent double-confirm or full capacity). Reactivates `DROPPED` enrollments. |
| **Gateway Redirects** *(handled by backend)* | Gateway | After SSLCommerz completes, the backend redirects the browser to:<br>• `${FRONTEND_URL}/payments/success?transactionId=<tranId>`<br>• `${FRONTEND_URL}/payments/fail?transactionId=<tranId>`<br>• `${FRONTEND_URL}/payments/cancel` |

---

### F. Study Materials (`/api/v1/materials`)

| Method & Path | Auth | Request Payload / Response Changes |
|---|---|---|
| `POST /api/v1/materials` | `TEACHER` | `multipart/form-data` — file field: **`file`**, body fields: `courseId`, `title`, `description?`.<br>**Limits:** Max **10 MB**, `1` file, allowed: `.jpg`, `.jpeg`, `.png`, `.webp`, `.pdf`.<br>**Security:** Verifies course ownership *before* uploading. Stored as private Cloudinary asset; response returns a **15-minute signed URL** in `fileUrl`. |
| `GET /api/v1/materials/:courseId` | `ADMIN`, `TEACHER`, `STUDENT` | `STUDENT` requires `ACTIVE` enrollment (`403`). `TEACHER` requires course ownership (`403`). Returns **15-minute signed `fileUrl`s**. |
| `DELETE /api/v1/materials/:id` | `ADMIN`, `TEACHER` | Only uploading teacher or `ADMIN` (`403`). Deletes private Cloudinary asset + DB record. |

---

### G. Weekly Reports (`/api/v1/weeklyReports`)

| Method & Path | Auth | Request Payload / Response Changes |
|---|---|---|
| `POST /api/v1/weeklyReports` | `ADMIN`, `TEACHER` | **Body:** `{ studentId, courseId, weekStartDate, daysPresent, daysAbsent, examScore?, behaviorStatus?, teacherComments? }`.<br>**Guards (`H2`):** `TEACHER` must own `courseId` (`403`); student must have `ACTIVE` enrollment (`400`). |
| `GET /api/v1/weeklyReports/my-reports` | `STUDENT` | Returns logged-in student's reports. |
| `GET /api/v1/weeklyReports/course/:courseId` | `ADMIN`, `TEACHER` | `TEACHER` must own `courseId` (`403`).<br>**Breaking (`H1`):** `student` narrowed to `{ id, user: { name } }` — **`student.user.email` and other student PII are no longer returned.** |

---

### H. Students, Teachers & Careers

| Method & Path | Auth | Notes / Breaking Changes |
|---|---|---|
| `PATCH /api/v1/students/:id` | `ADMIN`, `STUDENT` | **Security (`H3`):** `STUDENT` may only update their own record (`403` for any other student's `id` or `userId`). Returns `404` (previously `500`) if not found. Allowed fields: `{ contactNo?, bloodGroup? }`. |
| `GET /api/v1/teachers` | `ADMIN` | Returns **active hired teachers only** (`deletedAt: null`, `role: 'TEACHER'`), ordered newest-hired first, including each teacher's assigned `courses: [{ id, title, courseFee }]`, `image`, and `certifications`. |
| `POST /api/v1/teachers/:id/assign-course` | `ADMIN` | **NEW.** Body: `{ courseId: string }`. Assigns an active course directly from the Teacher Bar (`:id` accepts `teacher.id` or `teacher.userId`). Rejects inactive/departed teachers (`404`). |
| `DELETE /api/v1/teachers/:id/courses/:courseId` | `ADMIN` | **NEW.** Unassigns `courseId` from that teacher (`Course.teacherId = null`). |
| `GET /api/v1/teachers/my-classes` | `TEACHER`, `ADMIN` | Excludes soft-deleted courses and counts only `ACTIVE` enrollments. |
| `PATCH /api/v1/teachers/:id` | `ADMIN` | **Now validated (`M10`):** `{ contactNo?: string (max 15), salary?: int >= 0 }`. |
| `POST /api/v1/careers/apply` | Public | **Now validated (`M10`):** `email` must be a valid email; `resumeLink` must be a valid `http://` or `https://` URL (`javascript:` blocked). |
| `PATCH /api/v1/careers/:id/status` | `ADMIN` | **Breaking (`M8`):** Allowed values are `PENDING \| REVIEWED \| REJECTED` only (`HIRED` is rejected with `400`). Already-`HIRED` applications cannot have their status changed (`400`). |
| `POST /api/v1/careers/:id/hire` | `ADMIN` | **Body:** `{ salary: int >= 0, bio?: string (max 2000) }`.<br>**Response (`H5`):** Includes a unique 16-char cryptographic `temporaryPassword` and **`requiresPasswordReset: true`** (with `Cache-Control: no-store`). Returns `409` if email already has a `User` account or on duplicate concurrent hire. |

---

## 3. Validation & Error Handling

### Unified Error Response Shape
The raw `err` property has been **removed** from all responses. Frontend error interceptors should read `message` and `errorSources`:

```json
{
  "success": false,
  "message": "Zod Validation Error",
  "errorSources": [
    {
      "path": "courseFee",
      "message": "Course fee must be a whole number"
    }
  ]
}
```
*(In `development`, an optional `stack` string may also be present. In `production`, unexpected `500` errors always return `"Something went wrong!"` without internal details.)*

### HTTP Status Codes to Handle
| Code | Meaning | Typical Causes & UI Action |
|---|---|---|
| `400` | Bad Request | Zod validation error (`errorSources` lists per-field errors), Multer file size/type/count violation, malformed JSON, invalid state transition (e.g. confirming a `CANCELLED` invoice, setting `HIRED` via status endpoint), already enrolled, or self role-change. |
| `401` | Unauthorized | Missing/expired session cookie or soft-deleted account (`"This account has been deactivated."`). **Action:** Clear local auth state and redirect to `/login`. |
| `403` | Forbidden | Role mismatch, teacher accessing a course they don't teach, student editing another student's profile, un-enrolled student requesting materials, or untrusted `Origin`. **Action:** Show access-denied state. |
| `404` | Not Found | Missing record or soft-deleted course (`GET /courses/:id`, checkout, etc.). |
| `409` | Conflict | Duplicate unique field (`P2002`, e.g. email already registered), **course at `maxCapacity`**, or concurrent double-confirm / double-hire. **Action:** Display the server `message` directly (e.g. "Course has reached maximum capacity." / disable checkout button). |
| `500` | Server Error | Unexpected error or SSLCommerz gateway outage. Show generic retry banner. |

---

## 4. Workflow & Integration Guide

### 1. Student Sign-Up & Onboarding Flow
1. Student signs up via `POST /api/auth/sign-up/email` (or Google OAuth). Do **not** pass `role`.
2. Backend automatically creates a placeholder `Student` row (`schoolGrade: null`).
3. On login, call `GET /api/v1/profiles/me`. If `data.schoolGrade` is `null`, route the student to the onboarding form.
4. Submit onboarding to `POST /api/v1/profiles/setup-student` with `schoolGrade` (required) and optional `contactNo` (max 15), `address`, `dateOfBirth`. Backend upserts the existing placeholder cleanly.
5. After onboarding is complete, subsequent profile edits (`contactNo`, `bloodGroup`) use `PATCH /api/v1/students/:myStudentOrUserId`.

### 2. Course Purchase & SSLCommerz Checkout Flow
1. Student clicks **Enroll / Pay** → Frontend calls `POST /api/v1/payments/init` with `{ courseId }`.
   - If `409`: Show "Course is full" and disable enrollment.
   - If `400`: Show server message (already enrolled, or pending manual payment awaiting admin approval).
   - If `200`: Redirect browser (`window.location.href = data.url`) to SSLCommerz.
2. If the student abandons checkout and clicks **Pay** again later, the backend automatically cancels the abandoned SSLCommerz `PENDING` invoice and issues a fresh transaction ID — no special frontend cleanup needed.
3. After payment, SSLCommerz posts to the backend, which validates `val_id` + amount + `BDT`, marks `PENDING → PAID`, creates/reactivates `ACTIVE` enrollment, and redirects to:
   - `/payments/success?transactionId=<tranId>` → Re-fetch `GET /api/v1/enrollments/my-courses` and `GET /api/v1/payments/my-payments`.
   - `/payments/fail?transactionId=<tranId>` → Show retry button.
   - `/payments/cancel` → Return to course page.
4. **Never** call `/api/v1/payments/success/:tranId`, `/fail/:tranId`, `/cancel/:tranId`, or `/ipn` from frontend code — they are gateway callbacks only.

### 3. Paid Study Material Viewing Flow (Signed URLs)
1. Call `GET /api/v1/materials/:courseId` when opening the course materials tab.
2. Each material's `fileUrl` is a **15-minute signed Cloudinary URL**.
3. **Important:** Do not store `fileUrl` in `localStorage` or long-lived client caches. If a user keeps a tab open >15 minutes and a PDF/image fails to load (`401`/`403` from Cloudinary), re-fetch `GET /api/v1/materials/:courseId` to obtain fresh signed URLs.
4. When a teacher uploads a new material (`POST /api/v1/materials`), the response already includes a fresh signed `fileUrl` for immediate preview.

### 4. Admin Teacher Hiring & Course Assignment Flow
1. Review applicants via `GET /api/v1/careers`.
2. Status dropdown (`PATCH /api/v1/careers/:id/status`) must only offer `PENDING`, `REVIEWED`, and `REJECTED` — disable the dropdown once an applicant's status is `HIRED`.
3. Clicking **Hire** calls `POST /api/v1/careers/:id/hire` with `{ salary, bio? }`.
4. Display the returned one-time `temporaryPassword` in a modal with a "Copy" button and a notice that the teacher should reset it (`requiresPasswordReset: true`). Do not persist `temporaryPassword` in browser storage.
5. **Assigning Courses to Active Teachers (Teacher Bar & Course Forms):**
   - After hiring (`POST /api/v1/careers/:id/hire`), refetch `GET /api/v1/teachers` — the newly hired teacher immediately appears at the top with `courses: []`.
   - **From the Teacher Bar:** Show `teacher.courses` badges (unassign via `DELETE /api/v1/teachers/:teacherId/courses/:courseId`) and an **"Assign Course"** button populated from `GET /api/v1/courses?unassigned=true` submitting `POST /api/v1/teachers/:teacherId/assign-course` with `{ courseId }`.
   - **When Creating a Course (`POST /api/v1/courses`):** Populate the teacher dropdown from `GET /api/v1/teachers` (`value={teacher.id}`), or leave empty (`""` / `null`) to create an unassigned course.
   - **When Assigning Later on a Course:** On any course where `course.teacher === null`, render an **"Assign Teacher"** dropdown calling `PATCH /api/v1/courses/:courseId/assign-teacher` with `{ teacherId }` (or `{ teacherId: null }` to unassign).

### 5. Admin Manual Enrollment Flow
- Call `POST /api/v1/enrollments` with:
  - `{ studentId, courseId }` or `{ studentId, courseId, waiveFee: true }` for complimentary/scholarship enrollments (recorded at `amount: 0`, does not inflate revenue).
  - `{ studentId, courseId, paymentMethod: "CASH" }` when offline payment was collected (records `courseFee` in revenue).
- Handle `409` if the course has reached `maxCapacity`.
