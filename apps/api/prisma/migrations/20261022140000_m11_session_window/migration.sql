-- M11: a roll call or CSV import records one instant (the class time), so opens_at = closes_at.
-- The GPS-era rule required an open window (closes_at > opens_at).
ALTER TABLE "attendance_sessions" DROP CONSTRAINT IF EXISTS "attendance_sessions_window_order";
ALTER TABLE "attendance_sessions"
  ADD CONSTRAINT "attendance_sessions_window_order" CHECK ("closes_at" >= "opens_at");
