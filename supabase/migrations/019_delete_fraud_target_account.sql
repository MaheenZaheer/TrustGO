-- 019_delete_fraud_target_account.sql
-- One-transaction fraud account deletion, plus ride triggers that allow
-- driver/vehicle detach during deletion.

-- 1. Allow a ride to be detached from a driver during account deletion.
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

-- 2. Allow a ride to be detached from its vehicle during account deletion.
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

-- 3. Delete one fraud-reported account and its app data in one transaction.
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

  -- Clear all fraud-report references to the target before deleting rows.
  UPDATE public.ride_photo_verifications
  SET mismatch_target_user_id = NULL
  WHERE mismatch_target_user_id = p_user_id;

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
  UPDATE public.admin_audit_logs
  SET admin_id = NULL WHERE admin_id = p_user_id;
  UPDATE public.admin_actions
  SET admin_id = NULL WHERE admin_id = p_user_id;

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
