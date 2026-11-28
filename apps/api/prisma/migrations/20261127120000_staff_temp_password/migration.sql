-- Staff accounts are created by an admin with a temporary password (design 09).
-- must_change_password: the session is limited to "set my password" until a permanent one is chosen.
-- temp_password_expires_at: the temporary password stops working after this time.
-- Additive with a default, so existing accounts are unaffected.
ALTER TABLE "users" ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "temp_password_expires_at" TIMESTAMPTZ(6);
