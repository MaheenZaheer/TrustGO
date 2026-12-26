-- Fix every UPDATE on rides failing with:
--   invalid input value for enum gender_type: "" (22P02)
--
-- The BEFORE UPDATE trigger trg_require_verified_female_driver calls
-- require_verified_female_driver_for_women_ride(). That function casts the
-- empty string literal '' to the gender_type enum through
-- COALESCE(u.gender, ''). PostgreSQL resolves the cast when it plans the IF
-- statement, so the error happens on any rides UPDATE (share, cancel, accept).
--
-- Cast users.gender to text before COALESCE so '' stays text.

CREATE OR REPLACE FUNCTION public.require_verified_female_driver_for_women_ride()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.status = 'pending'
     AND NEW.status = 'accepted'
     AND OLD.ride_type = 'Women Driver'
     AND NOT EXISTS (
       SELECT 1
       FROM public.users u
       INNER JOIN public.vehicles v
         ON v.driver_id = u.id
        AND v.id = NEW.vehicle_id
        AND v.is_verified = true
       WHERE u.id = NEW.driver_id
         AND u.role = 'driver'
         AND u.is_active = true
         AND lower(COALESCE(u.gender::text, '')) = 'female'
     ) THEN
    RAISE EXCEPTION 'Women Driver rides require an active female driver and their verified vehicle.';
  END IF;

  RETURN NEW;
END;
$$;
