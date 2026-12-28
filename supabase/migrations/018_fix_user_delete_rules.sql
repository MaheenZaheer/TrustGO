-- 018_fix_user_delete_rules.sql
-- Fix delete rules on every foreign key in public that points to
-- auth.users(id) or public.users(id).
--
-- Rule:
--   * Nullable column: ON DELETE SET NULL (other users' data points to it).
--   * NOT NULL column: ON DELETE CASCADE (the row belongs to that user).
--
-- Special cases:
--   * driver_verification_applications.reviewed_by: SET NULL, and the decision
--     CHECK is relaxed so approved/rejected rows can keep their history when
--     the reviewer account is deleted. The guard trigger allows this system
--     nullify step when no auth session is present.
--   * admin_audit_logs.admin_id and admin_actions.admin_id: made nullable and
--     SET NULL, so audit history is kept when an admin account is deleted.
--
-- The migration reads the live constraints from pg_constraint, so it also
-- fixes constraints whose names or current rules differ from the migrations.
-- It is safe to run again: it changes a key only when its rule is wrong.

-- 1. Make admin audit/history owner columns nullable so SET NULL keeps history.
ALTER TABLE IF EXISTS public.admin_audit_logs
  ALTER COLUMN admin_id DROP NOT NULL;
ALTER TABLE IF EXISTS public.admin_actions
  ALTER COLUMN admin_id DROP NOT NULL;

-- 2. Allow reviewed_by to become NULL on approved/rejected rows when the
--    reviewer account is deleted. Other decision fields stay as they are.
ALTER TABLE public.driver_verification_applications
  DROP CONSTRAINT IF EXISTS driver_verification_application_decision_check;
ALTER TABLE public.driver_verification_applications
  ADD CONSTRAINT driver_verification_application_decision_check CHECK (
    (status = 'pending'
      AND reviewed_at IS NULL
      AND reviewed_by IS NULL
      AND rejection_reason IS NULL)
    OR
    (status = 'approved'
      AND reviewed_at IS NOT NULL
      AND rejection_reason IS NULL)
    OR
    (status = 'rejected'
      AND reviewed_at IS NOT NULL
      AND char_length(btrim(COALESCE(rejection_reason, ''))) BETWEEN 1 AND 1000)
  );

-- 3. Let the reviewer FK nullify step pass the guard trigger. Only a row whose
--    reviewed_by goes from a value to NULL, with every other field unchanged
--    and no auth session present, may pass without an admin session.
CREATE OR REPLACE FUNCTION public.guard_driver_verification_application()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NULL
       OR auth.uid() IS DISTINCT FROM NEW.driver_id
       OR NEW.status <> 'pending'
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.rejection_reason IS NOT NULL
       OR NEW.submitted_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION
        'Drivers may only submit a new pending verification application for themselves.';
    END IF;

    PERFORM pg_advisory_xact_lock(pg_catalog.hashtext(NEW.driver_id::text));

    IF NOT EXISTS (
      SELECT 1
      FROM public.users AS driver
      WHERE driver.id = NEW.driver_id
        AND driver.role::text = 'driver'
        AND driver.is_active = true
    ) OR NOT EXISTS (
      SELECT 1
      FROM public.vehicles AS vehicle
      WHERE vehicle.id = NEW.vehicle_id
        AND vehicle.driver_id = NEW.driver_id
    ) THEN
      RAISE EXCEPTION
        'An active driver and their own vehicle are required to apply.';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.driver_verification_applications AS existing
      WHERE existing.driver_id = NEW.driver_id
        AND existing.status = 'approved'
    ) THEN
      RAISE EXCEPTION
        'An approved driver must contact support before submitting another application.';
    END IF;

    RETURN NEW;
  END IF;

  -- Foreign key ON DELETE SET NULL from a deleted reviewer account.
  IF auth.uid() IS NULL
     AND NEW.reviewed_by IS NULL
     AND OLD.reviewed_by IS NOT NULL
     AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id
     AND NEW.vehicle_id IS NOT DISTINCT FROM OLD.vehicle_id
     AND NEW.submitted_at IS NOT DISTINCT FROM OLD.submitted_at
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.reviewed_at IS NOT DISTINCT FROM OLD.reviewed_at
     AND NEW.rejection_reason IS NOT DISTINCT FROM OLD.rejection_reason THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL
     OR NOT public.is_driver_verification_admin()
     OR OLD.status <> 'pending'
     OR NEW.driver_id IS DISTINCT FROM OLD.driver_id
     OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.status NOT IN ('approved', 'rejected')
     OR NEW.reviewed_by IS DISTINCT FROM auth.uid()
     OR NEW.reviewed_at IS NULL THEN
    RAISE EXCEPTION
      'Only an active administrator may make one final decision on a pending application.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_driver_verification_application()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_driver_verification_application
  ON public.driver_verification_applications;
CREATE TRIGGER trg_guard_driver_verification_application
  BEFORE INSERT OR UPDATE ON public.driver_verification_applications
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_driver_verification_application();

-- 4. Set the correct delete rule on every user foreign key in public.
DO $$
DECLARE
  r record;
  v_rule_type text;
  v_rule_sql text;
BEGIN
  FOR r IN
    SELECT
      c.conname,
      tn.nspname AS table_schema,
      tc.relname AS table_name,
      rn.nspname AS ref_schema,
      rc.relname AS ref_table,
      c.confdeltype::text AS current_rule,
      EXISTS (
        SELECT 1
        FROM unnest(c.conkey) AS k(attnum)
        JOIN pg_attribute AS a
          ON a.attrelid = c.conrelid
         AND a.attnum = k.attnum
        WHERE a.attnotnull
      ) AS has_not_null,
      (
        SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord)
        FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute AS a
          ON a.attrelid = c.conrelid
         AND a.attnum = k.attnum
      ) AS columns_sql,
      (
        SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord)
        FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute AS a
          ON a.attrelid = c.confrelid
         AND a.attnum = k.attnum
      ) AS ref_columns_sql
    FROM pg_constraint AS c
    JOIN pg_class AS tc ON tc.oid = c.conrelid
    JOIN pg_namespace AS tn ON tn.oid = tc.relnamespace
    JOIN pg_class AS rc ON rc.oid = c.confrelid
    JOIN pg_namespace AS rn ON rn.oid = rc.relnamespace
    WHERE c.contype = 'f'
      AND tn.nspname = 'public'
      AND (
        (rn.nspname = 'auth' AND rc.relname = 'users')
        OR (rn.nspname = 'public' AND rc.relname = 'users')
      )
  LOOP
    v_rule_type := CASE WHEN r.has_not_null THEN 'c' ELSE 'n' END;

    IF r.current_rule = v_rule_type THEN
      CONTINUE;
    END IF;

    v_rule_sql := CASE v_rule_type
      WHEN 'c' THEN 'ON DELETE CASCADE'
      ELSE 'ON DELETE SET NULL'
    END;

    EXECUTE format(
      'ALTER TABLE %I.%I DROP CONSTRAINT %I',
      r.table_schema,
      r.table_name,
      r.conname
    );

    EXECUTE format(
      'ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%s) REFERENCES %I.%I (%s) %s',
      r.table_schema,
      r.table_name,
      r.conname,
      r.columns_sql,
      r.ref_schema,
      r.ref_table,
      r.ref_columns_sql,
      v_rule_sql
    );

    RAISE NOTICE 'Changed %.%.% to %',
      r.table_schema, r.table_name, r.conname, v_rule_sql;
  END LOOP;
END
$$;

NOTIFY pgrst, 'reload schema';
