-- audit_logs.actor_id is ON DELETE SET NULL, but the append-only trigger refused every UPDATE, so
-- deleting any user who had ever acted (rejecting a pending sign-up) failed with
-- "audit_logs is append-only" and rolled the whole request back.
-- Allow exactly one kind of update: actor_id going to NULL with every other column unchanged
-- (what the foreign key does). Everything else, and every DELETE, is still refused.
CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.actor_id IS NOT NULL
     AND NEW.actor_id IS NULL
     AND (to_jsonb(NEW) - 'actor_id') = (to_jsonb(OLD) - 'actor_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
