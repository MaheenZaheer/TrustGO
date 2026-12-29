-- 019_delete_fraud_target_account.sql
-- One-transaction fraud account deletion, plus delete-rule and trigger fixes
-- that migration 018 did not cover.

-- 1. Allow approved/rejected applications to keep their history when the
--    reviewer account is deleted (reviewed_by is ON DELETE SET NULL).
ALTER TABLE public.driver_verification_applications
  DROP CONSTRAINT IF EXISTS driver_verification_application_decision_check;
ALTER TABLE public.driver_verification_applications
  ADD CONSTRAINT driver_verification_application_decision_check CHECK (
    (status IN ('draft', 'pending')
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

-- Let the reviewer FK nullify step pass the guard trigger. Only a row whose
-- reviewed_by goes from a value to NULL, with every other field unchanged
-- and no auth session present, may pass without an admin session.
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
       OR NEW.status <> 'draft'
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.rejection_reason IS NOT NULL
       OR NEW.submitted_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'Drivers may only create a draft verification application for themselves.';
    END IF;

    PERFORM pg_advisory_xact_lock(pg_catalog.hashtext(NEW.driver_id::text));

    IF NOT EXISTS (
      SELECT 1 FROM public.users AS driver
      WHERE driver.id = NEW.driver_id
        AND driver.role::text = 'driver'
        AND driver.is_active = true
    ) OR NOT EXISTS (
      SELECT 1 FROM public.vehicles AS vehicle
      WHERE vehicle.id = NEW.vehicle_id
        AND vehicle.driver_id = NEW.driver_id
    ) THEN
      RAISE EXCEPTION 'An active driver and their own vehicle are required to apply.';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.driver_verification_applications AS existing
      WHERE existing.driver_id = NEW.driver_id
        AND existing.status = 'approved'
    ) THEN
      RAISE EXCEPTION 'An approved driver must contact support before submitting another application.';
    END IF;

    RETURN NEW;
  END IF;

  -- Foreign key ON DELETE SET NULL from a deleted reviewer account.
  IF auth.uid() IS NULL
     AND NEW.reviewed_by IS NULL
     AND OLD.reviewed_by IS NOT NULL
     AND NEW.id IS NOT DISTINCT FROM OLD.id
     AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id
     AND NEW.vehicle_id IS NOT DISTINCT FROM OLD.vehicle_id
     AND NEW.submitted_at IS NOT DISTINCT FROM OLD.submitted_at
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.reviewed_at IS NOT DISTINCT FROM OLD.reviewed_at
     AND NEW.rejection_reason IS NOT DISTINCT FROM OLD.rejection_reason THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft'
     AND auth.uid() = OLD.driver_id
     AND NEW.id IS NOT DISTINCT FROM OLD.id
     AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id
     AND NEW.vehicle_id IS NOT DISTINCT FROM OLD.vehicle_id
     AND NEW.status = 'pending'
     AND NEW.submitted_at IS NOT DISTINCT FROM now()
     AND NEW.reviewed_at IS NULL
     AND NEW.reviewed_by IS NULL
     AND NEW.rejection_reason IS NULL THEN
    IF EXISTS (
      SELECT 1
      FROM unnest(ARRAY[
        'cnic_front', 'cnic_back', 'driving_license',
        'vehicle_registration', 'vehicle_photo', 'profile_photo'
      ]) AS required(document_type)
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.driver_verification_documents AS document
        WHERE document.application_id = OLD.id
          AND document.driver_id = OLD.driver_id
          AND document.document_type = required.document_type
      )
    ) THEN
      RAISE EXCEPTION 'All six required verification documents must be uploaded before submission.';
    END IF;
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL
     OR NOT public.is_driver_verification_admin()
     OR OLD.status <> 'pending'
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.driver_id IS DISTINCT FROM OLD.driver_id
     OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.status NOT IN ('approved', 'rejected')
     OR NEW.reviewed_by IS DISTINCT FROM auth.uid()
     OR NEW.reviewed_at IS NULL THEN
    RAISE EXCEPTION 'Only an active administrator may decide a submitted pending application.';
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

-- 2. Audit history must never be erased. Change the admin owner foreign keys
--    from ON DELETE CASCADE to ON DELETE RESTRICT. The delete route blocks
--    admin targets, so a non-admin account delete is not affected.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname, tn.nspname AS table_schema, tc.relname AS table_name
    FROM pg_constraint AS c
    JOIN pg_class AS tc ON tc.oid = c.conrelid
    JOIN pg_namespace AS tn ON tn.oid = tc.relnamespace
    JOIN pg_class AS rc ON rc.oid = c.confrelid
    JOIN pg_namespace AS rn ON rn.oid = rc.relnamespace
    JOIN pg_attribute AS a
      ON a.attrelid = c.conrelid
     AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f'
      AND tn.nspname = 'public'
      AND tc.relname IN ('admin_audit_logs', 'admin_actions')
      AND a.attname = 'admin_id'
      AND rn.nspname IN ('public', 'auth')
      AND rc.relname = 'users'
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I DROP CONSTRAINT IF EXISTS %I',
      r.table_schema,
      r.table_name,
      r.conname
    );
  END LOOP;
END
$$;

ALTER TABLE public.admin_audit_logs
  DROP CONSTRAINT IF EXISTS admin_audit_logs_admin_id_fkey;
ALTER TABLE public.admin_audit_logs
  ADD CONSTRAINT admin_audit_logs_admin_id_fkey
  FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE public.admin_actions
  DROP CONSTRAINT IF EXISTS admin_actions_admin_id_fkey;
ALTER TABLE public.admin_actions
  ADD CONSTRAINT admin_actions_admin_id_fkey
  FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE RESTRICT;

-- 3. Allow a ride to be detached from a driver during account deletion.
CREATE OR REPLACE FUNCTION public.require_approved_application_for_ride_acceptance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status::text = 'accepted'
     AND NEW.driver_id IS NOT NULL
     AND NEW.vehicle_id IS NOT NULL
     AND (
       OLD.status::text IS DISTINCT FROM NEW.status::text
       OR OLD.driver_id IS DISTINCT FROM NEW.driver_id
       OR OLD.vehicle_id IS DISTINCT FROM NEW.vehicle_id
     )
     AND NOT public.driver_has_approved_application(NEW.driver_id, NEW.vehicle_id) THEN
    RAISE EXCEPTION
      'An approved driver application and verified vehicle are required to accept rides.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.require_approved_application_for_ride_acceptance()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_require_approved_application_for_ride_acceptance
  ON public.rides;
CREATE TRIGGER trg_require_approved_application_for_ride_acceptance
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.require_approved_application_for_ride_acceptance();

-- 4. Allow a ride to be detached from its vehicle during account deletion.
CREATE OR REPLACE FUNCTION public.phase1_validate_ride_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_category text;
BEGIN
  IF NEW.driver_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status::text NOT IN ('accepted', 'ongoing') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.status::text = NEW.status::text
     AND OLD.driver_id IS NOT DISTINCT FROM NEW.driver_id
     AND OLD.vehicle_id IS NOT DISTINCT FROM NEW.vehicle_id THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.driver_verification_applications AS application
    WHERE application.driver_id = NEW.driver_id
      AND application.status = 'approved'
      AND (
        NEW.vehicle_id IS NULL
        OR application.vehicle_id = NEW.vehicle_id
      )
  ) THEN
    RAISE EXCEPTION 'The driver identity documents have not been verified.';
  END IF;

  IF NEW.vehicle_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.vehicles AS vehicle
    WHERE vehicle.id = NEW.vehicle_id
      AND vehicle.driver_id = NEW.driver_id
      AND vehicle.is_verified = true
  ) THEN
    RAISE EXCEPTION 'The vehicle has not been verified.';
  END IF;

  v_category := COALESCE(NEW.ride_category::text, NEW.ride_type::text);

  IF NOT public.driver_matches_ride_gender(
    NEW.passenger_id,
    NEW.driver_id,
    v_category,
    NEW.driver_gender_preference
  ) THEN
    RAISE EXCEPTION
      'The driver does not match the gender preference for this ride.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.phase1_validate_ride_assignment()
  FROM PUBLIC, anon, authenticated;

-- Drop any live trigger that calls this function, then add one clear trigger.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT t.tgname
    FROM pg_trigger AS t
    WHERE t.tgrelid = 'public.rides'::regclass
      AND NOT t.tgisinternal
      AND t.tgfoid = 'public.phase1_validate_ride_assignment()'::regprocedure
  LOOP
    EXECUTE format('DROP TRIGGER %I ON public.rides', r.tgname);
  END LOOP;
END
$$;

CREATE TRIGGER trg_phase1_validate_ride_assignment
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.phase1_validate_ride_assignment();

-- 5. Delete one fraud-reported account and its app data in one transaction.
--    Only the service role can run it. It clears target references, removes
--    owned rows, then deletes public.users and auth.users together. Any error
--    rolls back the whole transaction.
CREATE OR REPLACE FUNCTION public.delete_fraud_target_account(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_profile record;
  v_report record;
  v_ride_ids uuid[];
  v_vehicle_ids uuid[];
BEGIN
  -- Run as a system transaction: no end-user auth context for ride triggers.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);

  SELECT id, full_name, email, role
  INTO v_profile
  FROM public.users
  WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNT_NOT_FOUND: The requested user was not found.'
      USING ERRCODE = 'P0002';
  END IF;
  IF v_profile.role = 'admin' THEN
    RAISE EXCEPTION 'ADMIN_TARGET: Admin accounts cannot be deleted with this action.'
      USING ERRCODE = '22023';
  END IF;

  SELECT ride_id, mismatch_reason
  INTO v_report
  FROM public.ride_photo_verifications
  WHERE mismatch_target_user_id = p_user_id
    AND mismatch_blocked = true
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FRAUD_TARGET: This account is not the target of an identity fraud report.'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(array_agg(id), '{}'::uuid[])
  INTO v_ride_ids
  FROM public.rides
  WHERE passenger_id = p_user_id;

  SELECT COALESCE(array_agg(id), '{}'::uuid[])
  INTO v_vehicle_ids
  FROM public.vehicles
  WHERE driver_id = p_user_id;

  -- Keep mismatch_target_user_id until the user row is deleted. The FK
  -- ON DELETE SET NULL clears it in the same transaction and keeps the
  -- fraud record until the account delete succeeds.
  UPDATE public.ride_photo_verifications
  SET mismatch_reported_by = NULL
  WHERE mismatch_reported_by = p_user_id;

  UPDATE public.ride_photo_verifications
  SET admin_resolved_by = NULL
  WHERE admin_resolved_by = p_user_id;

  -- Delete child rows of the target passenger's rides.
  DELETE FROM public.route_deviation_events WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.unexpected_stop_events WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.ride_pin_verifications WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.ride_status_history WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.ratings WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.ride_emergencies WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.ride_photo_verifications WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.safety_alerts WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.sos_incidents WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.ride_location_points WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.ride_pins WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.notifications WHERE ride_id = ANY(v_ride_ids);
  DELETE FROM public.ride_driver_rejections WHERE ride_id = ANY(v_ride_ids);

  -- Remove vehicle verification rows and detach rides from the vehicles.
  DELETE FROM public.vehicle_verifications WHERE vehicle_id = ANY(v_vehicle_ids);
  UPDATE public.rides
  SET vehicle_id = NULL
  WHERE vehicle_id = ANY(v_vehicle_ids);

  -- Clear references from other users' rows.
  UPDATE public.driver_verification_applications
  SET reviewed_by = NULL WHERE reviewed_by = p_user_id;
  UPDATE public.driver_verifications
  SET verified_by = NULL WHERE verified_by = p_user_id;
  UPDATE public.passenger_verifications
  SET verified_by = NULL WHERE verified_by = p_user_id;
  UPDATE public.vehicle_verifications
  SET reviewed_by = NULL WHERE reviewed_by = p_user_id;
  UPDATE public.safety_alerts
  SET acknowledged_by = NULL WHERE acknowledged_by = p_user_id;
  UPDATE public.sos_incidents
  SET acknowledged_by = NULL WHERE acknowledged_by = p_user_id;
  UPDATE public.sos_incidents
  SET resolved_by = NULL WHERE resolved_by = p_user_id;
  UPDATE public.ride_emergencies
  SET resolved_by = NULL WHERE resolved_by = p_user_id;
  -- Delete rows owned by the target user.
  DELETE FROM public.driver_verification_documents WHERE driver_id = p_user_id;
  DELETE FROM public.driver_verification_applications WHERE driver_id = p_user_id;
  DELETE FROM public.driver_verifications WHERE driver_id = p_user_id;
  DELETE FROM public.passenger_verifications WHERE passenger_id = p_user_id;
  DELETE FROM public.emergency_contacts WHERE passenger_id = p_user_id;
  DELETE FROM public.trusted_contacts WHERE user_id = p_user_id;
  DELETE FROM public.notifications WHERE user_id = p_user_id;
  DELETE FROM public.driver_locations WHERE driver_id = p_user_id;
  DELETE FROM public.ride_driver_rejections WHERE driver_id = p_user_id;
  DELETE FROM public.ride_pins WHERE passenger_id = p_user_id;
  DELETE FROM public.ride_location_points WHERE recorded_by = p_user_id;
  DELETE FROM public.ratings WHERE passenger_id = p_user_id;
  DELETE FROM public.ratings WHERE driver_id = p_user_id;
  DELETE FROM public.ride_emergencies WHERE passenger_id = p_user_id;
  DELETE FROM public.ride_emergencies WHERE driver_id = p_user_id;
  DELETE FROM public.ride_status_history WHERE changed_by = p_user_id;
  DELETE FROM public.sos_incidents WHERE triggered_by = p_user_id;
  DELETE FROM public.sos_incidents WHERE user_id = p_user_id;
  DELETE FROM public.safety_alerts WHERE user_id = p_user_id;
  DELETE FROM public.admin_actions WHERE target_user_id = p_user_id;

  -- Detach the target driver from rides, then delete vehicles and rides.
  UPDATE public.rides
  SET driver_id = NULL
  WHERE driver_id = p_user_id;
  DELETE FROM public.vehicles WHERE driver_id = p_user_id;
  DELETE FROM public.rides WHERE passenger_id = p_user_id;

  -- Delete profile and login account in the same transaction.
  DELETE FROM public.users WHERE id = p_user_id;
  DELETE FROM auth.users WHERE id = p_user_id;

  RETURN jsonb_build_object(
    'userId', p_user_id,
    'email', v_profile.email,
    'role', v_profile.role,
    'rideId', v_report.ride_id,
    'fraudReason', v_report.mismatch_reason
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_fraud_target_account(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_fraud_target_account(uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
