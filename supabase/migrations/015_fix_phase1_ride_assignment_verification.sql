-- Fix public.phase1_validate_ride_assignment() so it reads the tables the
-- admin approval flow writes to:
--   * public.driver_verification_applications (status = 'approved')
--   * public.vehicles (is_verified = true)
-- The old function read public.driver_verifications and
-- public.vehicle_verifications. Those tables get no rows from the admin
-- driver review approval, so accepting a ride always failed.
-- Existing gender-preference and vehicle verification checks are kept.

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

  IF NEW.vehicle_id IS NULL OR NOT EXISTS (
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

NOTIFY pgrst, 'reload schema';
