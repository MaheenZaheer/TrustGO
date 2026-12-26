-- Gender-aware ride matching for TrustGO.
-- Additive migration: adds driver opt-in for male passengers and ride driver_gender_preference.
-- Preserves existing fare, booking, verification, and RLS rules.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS accept_male_passengers boolean NOT NULL DEFAULT false;

ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS driver_gender_preference text NOT NULL DEFAULT 'either';

ALTER TABLE public.rides
  DROP CONSTRAINT IF EXISTS rides_driver_gender_preference_check;
ALTER TABLE public.rides
  ADD CONSTRAINT rides_driver_gender_preference_check
  CHECK (driver_gender_preference IN ('female', 'male', 'either'));

-- Keep accept_male_passengers disabled for non-female accounts.
CREATE OR REPLACE FUNCTION public.enforce_driver_accept_male_passengers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF lower(btrim(COALESCE(NEW.gender::text, ''))) <> 'female' THEN
    NEW.accept_male_passengers := false;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_driver_accept_male_passengers()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enforce_driver_accept_male_passengers()
  TO authenticated;

DROP TRIGGER IF EXISTS trg_enforce_driver_accept_male_passengers
  ON public.users;
CREATE TRIGGER trg_enforce_driver_accept_male_passengers
  BEFORE INSERT OR UPDATE OF gender, accept_male_passengers ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_driver_accept_male_passengers();

-- Authoritative gender-matching predicate evaluated in PostgreSQL.
CREATE OR REPLACE FUNCTION public.driver_matches_ride_gender(
  p_passenger_id uuid,
  p_driver_id uuid,
  p_ride_category text,
  p_driver_gender_preference text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users AS passenger
    INNER JOIN public.users AS driver ON driver.id = p_driver_id
    WHERE passenger.id = p_passenger_id
      AND driver.role::text = 'driver'
      AND driver.is_active = true
      AND (
        CASE
          WHEN lower(btrim(COALESCE(p_ride_category, ''))) = 'women driver'
            OR lower(btrim(COALESCE(p_driver_gender_preference, ''))) = 'female'
          THEN
            lower(btrim(COALESCE(passenger.gender::text, ''))) = 'female'
            AND lower(btrim(COALESCE(driver.gender::text, ''))) = 'female'
            AND driver.gender_verified = true
          WHEN lower(btrim(COALESCE(p_driver_gender_preference, ''))) = 'male'
          THEN
            lower(btrim(COALESCE(driver.gender::text, ''))) = 'male'
            OR (
              lower(btrim(COALESCE(passenger.gender::text, ''))) <> 'female'
              AND lower(btrim(COALESCE(driver.gender::text, ''))) = 'female'
              AND driver.gender_verified = true
              AND driver.accept_male_passengers = true
            )
          WHEN lower(btrim(COALESCE(p_driver_gender_preference, ''))) = 'either'
          THEN
            lower(btrim(COALESCE(passenger.gender::text, ''))) = 'female'
            AND (
              lower(btrim(COALESCE(driver.gender::text, ''))) = 'male'
              OR (
                lower(btrim(COALESCE(driver.gender::text, ''))) = 'female'
                AND driver.gender_verified = true
              )
            )
          ELSE false
        END
      )
  );
$$;

REVOKE ALL ON FUNCTION public.driver_matches_ride_gender(uuid, uuid, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_matches_ride_gender(uuid, uuid, text, text)
  TO authenticated;

-- Enforce passenger gender & driver_gender_preference rules on ride insert.
CREATE OR REPLACE FUNCTION public.enforce_ride_gender_preference_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_passenger_gender text;
  v_category text;
  v_pref text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT lower(btrim(COALESCE(u.gender::text, '')))
  INTO v_passenger_gender
  FROM public.users AS u
  WHERE u.id = NEW.passenger_id;

  v_category := lower(btrim(COALESCE(NEW.ride_category::text, NEW.ride_type::text, '')));
  v_pref := lower(btrim(COALESCE(NEW.driver_gender_preference, 'either')));

  IF v_category = 'women driver' THEN
    IF v_passenger_gender <> 'female' THEN
      RAISE EXCEPTION 'Only female passengers can book Women Driver rides.';
    END IF;
    NEW.driver_gender_preference := 'female';
    RETURN NEW;
  END IF;

  IF v_passenger_gender <> 'female' THEN
    IF v_pref <> 'male' THEN
      RAISE EXCEPTION 'Only female passengers can request a female or either driver.';
    END IF;
    NEW.driver_gender_preference := 'male';
    RETURN NEW;
  END IF;

  IF v_pref NOT IN ('female', 'male', 'either') THEN
    RAISE EXCEPTION 'Invalid driver gender preference.';
  END IF;
  NEW.driver_gender_preference := v_pref;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_ride_gender_preference_on_insert()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_ride_gender_preference_on_insert
  ON public.rides;
CREATE TRIGGER trg_enforce_ride_gender_preference_on_insert
  BEFORE INSERT ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_ride_gender_preference_on_insert();

-- Prevent altering driver_gender_preference after booking.
CREATE OR REPLACE FUNCTION public.prevent_ride_gender_preference_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND NEW.driver_gender_preference IS DISTINCT FROM OLD.driver_gender_preference THEN
    RAISE EXCEPTION 'Driver gender preference cannot be modified after booking.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_ride_gender_preference_update()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_ride_gender_preference_update
  ON public.rides;
CREATE TRIGGER trg_prevent_ride_gender_preference_update
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_ride_gender_preference_update();

-- Restrictive RLS policy so drivers only see/accept pending rides matching gender rules.
DROP POLICY IF EXISTS "gender_matching_rides_select_restrictive" ON public.rides;
CREATE POLICY "gender_matching_rides_select_restrictive"
  ON public.rides AS RESTRICTIVE FOR SELECT
  TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status::text = 'pending'
      AND driver_id IS NULL
      AND public.driver_matches_ride_gender(
        passenger_id,
        auth.uid(),
        COALESCE(ride_category::text, ride_type::text),
        driver_gender_preference
      )
    )
  );

DROP POLICY IF EXISTS "gender_matching_rides_update_restrictive" ON public.rides;
CREATE POLICY "gender_matching_rides_update_restrictive"
  ON public.rides AS RESTRICTIVE FOR UPDATE
  TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status::text = 'pending'
      AND driver_id IS NULL
      AND public.driver_matches_ride_gender(
        passenger_id,
        auth.uid(),
        COALESCE(ride_category::text, ride_type::text),
        driver_gender_preference
      )
    )
  )
  WITH CHECK (
    public.is_driver_verification_admin()
    OR auth.uid() = passenger_id
    OR auth.uid() = driver_id
  );

-- Enforce gender matching on ride acceptance trigger as well.
CREATE OR REPLACE FUNCTION public.enforce_ride_gender_matching_on_accept()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND OLD.status::text = 'pending'
     AND NEW.status::text = 'accepted'
     AND NOT public.driver_matches_ride_gender(
       NEW.passenger_id,
       NEW.driver_id,
       COALESCE(NEW.ride_category::text, NEW.ride_type::text),
       NEW.driver_gender_preference
     ) THEN
    RAISE EXCEPTION 'You are not eligible to accept this ride based on gender matching rules.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_ride_gender_matching_on_accept()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_ride_gender_matching_on_accept
  ON public.rides;
CREATE TRIGGER trg_enforce_ride_gender_matching_on_accept
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_ride_gender_matching_on_accept();

-- Update nearby approved drivers RPC to accept optional p_driver_gender_preference.
DROP FUNCTION IF EXISTS public.get_nearby_approved_available_drivers_for_category(
  double precision, double precision, double precision, text, integer
);

CREATE OR REPLACE FUNCTION public.get_nearby_approved_available_drivers_for_category(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision DEFAULT 5.0,
  p_ride_category text DEFAULT NULL,
  p_stale_minutes integer DEFAULT 15,
  p_driver_gender_preference text DEFAULT NULL
)
RETURNS TABLE (
  driver_id uuid,
  driver_name text,
  driver_gender text,
  vehicle_type text,
  vehicle_make text,
  vehicle_model text,
  vehicle_color text,
  latitude double precision,
  longitude double precision,
  updated_at timestamptz,
  distance_km double precision
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    driver.id AS driver_id,
    driver.full_name AS driver_name,
    driver.gender::text AS driver_gender,
    selected_vehicle.vehicle_type::text AS vehicle_type,
    selected_vehicle.make AS vehicle_make,
    selected_vehicle.model AS vehicle_model,
    selected_vehicle.color AS vehicle_color,
    location.latitude,
    location.longitude,
    location.updated_at,
    round(
      public.haversine_distance_km(
        p_lat, p_lng, location.latitude, location.longitude
      )::numeric,
      2
    )::double precision AS distance_km
  FROM public.driver_locations AS location
  INNER JOIN public.users AS driver ON driver.id = location.driver_id
  INNER JOIN public.users AS passenger ON passenger.id = auth.uid()
  INNER JOIN LATERAL (
    SELECT vehicle.vehicle_type, vehicle.make, vehicle.model, vehicle.color
    FROM public.vehicles AS vehicle
    INNER JOIN public.driver_verification_applications AS application
      ON application.vehicle_id = vehicle.id
     AND application.driver_id = driver.id
     AND application.status = 'approved'
    WHERE vehicle.driver_id = driver.id
      AND vehicle.is_verified = true
      AND (
        lower(btrim(p_ride_category)) = 'women driver'
        OR lower(btrim(COALESCE(vehicle.vehicle_type::text, ''))) =
          lower(btrim(p_ride_category))
      )
    ORDER BY vehicle.updated_at DESC
    LIMIT 1
  ) AS selected_vehicle ON true
  WHERE auth.uid() IS NOT NULL
    AND passenger.role::text = 'passenger'
    AND passenger.is_active = true
    AND p_lat BETWEEN -90 AND 90
    AND p_lng BETWEEN -180 AND 180
    AND p_radius_km > 0
    AND p_radius_km <= 100
    AND p_stale_minutes BETWEEN 1 AND 60
    AND lower(btrim(COALESCE(p_ride_category, ''))) IN (
      'standard', 'women driver', 'premium', 'suv'
    )
    AND driver.role::text = 'driver'
    AND driver.is_active = true
    AND location.is_online = true
    AND location.is_available = true
    AND location.updated_at >= now() - make_interval(mins => p_stale_minutes)
    AND public.haversine_distance_km(
      p_lat, p_lng, location.latitude, location.longitude
    ) <= p_radius_km
    AND public.driver_matches_ride_gender(
      passenger.id,
      driver.id,
      p_ride_category,
      COALESCE(
        NULLIF(lower(btrim(COALESCE(p_driver_gender_preference, ''))), ''),
        CASE
          WHEN lower(btrim(p_ride_category)) = 'women driver' THEN 'female'
          WHEN lower(btrim(COALESCE(passenger.gender::text, ''))) = 'female' THEN 'either'
          ELSE 'male'
        END
      )
    )
  ORDER BY distance_km ASC;
$$;

REVOKE ALL ON FUNCTION public.get_nearby_approved_available_drivers_for_category(
  double precision, double precision, double precision, text, integer, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_nearby_approved_available_drivers_for_category(
  double precision, double precision, double precision, text, integer, text
) TO authenticated;

NOTIFY pgrst, 'reload schema';
