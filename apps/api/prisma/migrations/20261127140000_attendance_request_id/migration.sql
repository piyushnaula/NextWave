-- Saving a roll call was not idempotent: a retry after a lost response created a second class and
-- counted every absentee twice. The form now sends a request id; the same id from the same teacher
-- maps to one session. NULLs are distinct in a unique index, so old rows and old clients are fine.
ALTER TABLE "attendance_sessions" ADD COLUMN "request_id" UUID;
CREATE UNIQUE INDEX "attendance_sessions_teacher_id_request_id_key" ON "attendance_sessions"("teacher_id", "request_id");
