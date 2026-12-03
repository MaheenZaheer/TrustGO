-- Harden driver availability, vehicle verification, ride requests, and earnings.
-- Existing users, vehicles, rides, and RLS remain in place.

DO $$
DECLARE
  status_data_type text;
  status_udt_name text;
  status_udt_schema text;
BEGIN
  IF to_regclass('public.users') IS NULL
     OR to_regclass('public.vehicles') IS NULL
     OR to_regclass('public.driver_locations') IS NULL
     OR to_regclass('public.rides') IS NULL THEN
    RAISE EXCEPTION
      'Driver portal prerequisites are missing; inspect the existing schema before applying this migration.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('users', 'id'),
        ('users', 'full_name'),
        ('users', 'phone'),
        ('users', 'role'),
        ('users', 'is_active'),
        ('users', 'gender'),
        ('vehicles', 'id'),
        ('vehicles', 'driver_id'),
        ('vehicles', 'vehicle_type'),
        ('vehicles', 'make'),
        ('vehicles', 'model'),
        ('vehicles', 'color'),
        ('vehicles', 'registration_number'),
        ('vehicles', 'is_verified'),
        ('vehicles', 'updated_at'),
        ('driver_locations', 'driver_id'),
        ('driver_locations', 'latitude'),
        ('driver_locations', 'longitude'),
        ('driver_locations', 'is_online'),
        ('driver_locations', 'is_available'),
        ('driver_locations', 'updated_at'),
        ('rides', 'id'),
        ('rides', 'passenger_id'),
        ('rides', 'driver_id'),
        ('rides', 'vehicle_id'),
        ('rides', 'status'),
        ('rides', 'ride_category'),
        ('rides', 'ride_type'),
        ('rides', 'payment_method'),
        ('rides', 'payment_status'),
        ('rides', 'final_fare'),
        ('rides', 'created_at')
    ) AS expected(table_name, column_name)
    WHERE NOT EXISTS (
      SELECT 1
      FROM information_schema.columns AS actual
      WHERE actual.table_schema = 'public'
        AND actual.table_name = expected.table_name
        AND actual.column_name = expected.column_name
    )
  ) THEN
    RAISE EXCEPTION
      'Existing driver or ride columns do not match the reviewed TrustGO schema; do not continue without reviewing the live schema.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('users', 'id', 'uuid'),
        ('users', 'is_active', 'boolean'),
        ('vehicles', 'id', 'uuid'),
        ('vehicles', 'driver_id', 'uuid'),
        ('vehicles', 'is_verified', 'boolean'),
        ('driver_locations', 'driver_id', 'uuid'),
        ('driver_locations', 'latitude', 'double precision'),
        ('driver_locations', 'longitude', 'double precision'),
        ('driver_locations', 'is_online', 'boolean'),
        ('driver_locations', 'is_available', 'boolean'),
        ('driver_locations', 'updated_at', 'timestamp with time zone'),
        ('rides', 'id', 'uuid'),
        ('rides', 'passenger_id', 'uuid'),
        ('rides', 'driver_id', 'uuid'),
        ('rides', 'vehicle_id', 'uuid'),
        ('rides', 'final_fare', 'numeric')
    ) AS expected(table_name, column_name, data_type)
    WHERE NOT EXISTS (
      SELECT 1
      FROM information_schema.columns AS actual
      WHERE actual.table_schema = 'public'
        AND actual.table_name = expected.table_name
        AND actual.column_name = expected.column_name
        AND actual.data_type = expected.data_type
    )
  ) THEN
    RAISE EXCEPTION
      'Existing driver table data types do not match the reviewed workflow requirements.';
  END IF;

  SELECT data_type, udt_name, udt_schema
  INTO status_data_type, status_udt_name, status_udt_schema
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'rides'
    AND column_name = 'status';

  IF status_data_type IS NULL THEN
    RAISE EXCEPTION 'public.rides.status is required.';
  ELSIF status_data_type = 'USER-DEFINED' AND EXISTS (
    SELECT required.status
    FROM unnest(
      ARRAY['pending', 'accepted', 'ongoing', 'completed', 'cancelled']
    ) AS required(status)
    WHERE NOT EXISTS (
      SELECT 1
      FROM pg_type AS t
      JOIN pg_namespace AS n ON n.oid = t.typnamespace
      JOIN pg_enum AS e ON e.enumtypid = t.oid
      WHERE n.nspname = status_udt_schema
        AND t.typname = status_udt_name
        AND e.enumlabel = required.status
    )
  ) THEN
    RAISE EXCEPTION
      'The existing ride status enum is missing lifecycle values; add enum values in a separate committed migration first.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN ('users', 'vehicles', 'driver_locations', 'rides')
      AND c.relrowsecurity = true
    GROUP BY n.nspname
    HAVING count(*) = 4
  ) THEN
    RAISE EXCEPTION
      'RLS must remain enabled on users, vehicles, driver_locations, and rides before applying driver workflow policies.';
  END IF;

  IF EXISTS (
    SELECT driver_id
    FROM public.rides
    WHERE driver_id IS NOT NULL
      AND status::text IN ('accepted', 'ongoing')
    GROUP BY driver_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'A driver has multiple active rides; resolve existing assignments before enabling atomic ride acceptance.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_rides_one_active_per_driver
  ON public.rides (driver_id)
  WHERE driver_id IS NOT NULL AND status IN ('accepted', 'ongoing');

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS gender_verified boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.is_driver_verification_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.users AS admin_user
      WHERE admin_user.id = auth.uid()
        AND admin_user.role::text = 'admin'
        AND admin_user.is_active = true
    );
$$;

REVOKE ALL ON FUNCTION public.is_driver_verification_admin()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_driver_verification_admin()
  TO authenticated;

DROP POLICY IF EXISTS "users_update_driver_gender_verification_admin"
  ON public.users;
CREATE POLICY "users_update_driver_gender_verification_admin"
  ON public.users FOR UPDATE
  TO authenticated
  USING (public.is_driver_verification_admin())
  WITH CHECK (public.is_driver_verification_admin());

CREATE OR REPLACE FUNCTION public.prevent_unauthorized_driver_gender_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL
       AND auth.uid() = NEW.id
       AND NEW.gender_verified = true THEN
      RAISE EXCEPTION 'Drivers cannot verify their own gender.';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.gender_verified IS NOT DISTINCT FROM OLD.gender_verified THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF auth.uid() = OLD.id
     OR NOT public.is_driver_verification_admin()
     OR NEW.role::text <> 'driver'
     OR (to_jsonb(NEW) - 'gender_verified')
       IS DISTINCT FROM (to_jsonb(OLD) - 'gender_verified') THEN
    RAISE EXCEPTION
      'Only an administrator can change driver gender verification.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_unauthorized_driver_gender_verification()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prevent_unauthorized_driver_gender_verification()
  TO authenticated;

DROP TRIGGER IF EXISTS trg_prevent_unauthorized_driver_gender_verification
  ON public.users;
CREATE TRIGGER trg_prevent_unauthorized_driver_gender_verification
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_unauthorized_driver_gender_verification();

CREATE OR REPLACE FUNCTION public.driver_can_receive_ride_request(
  p_ride_category text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND lower(btrim(COALESCE(p_ride_category, ''))) IN (
      'standard', 'women driver', 'premium', 'suv'
    )
    AND EXISTS (
      SELECT 1
      FROM public.users AS u
      INNER JOIN public.driver_locations AS dl
        ON dl.driver_id = u.id
      WHERE u.id = auth.uid()
        AND u.role::text = 'driver'
        AND u.is_active = true
        AND dl.is_online = true
        AND dl.is_available = true
        AND dl.updated_at >= now() - interval '15 minutes'
        AND NOT EXISTS (
          SELECT 1
          FROM public.rides AS active_ride
          WHERE active_ride.driver_id = u.id
            AND active_ride.status::text IN ('accepted', 'ongoing')
        )
        AND (
          (
            lower(btrim(p_ride_category)) = 'women driver'
            AND lower(btrim(COALESCE(u.gender::text, ''))) = 'female'
            AND u.gender_verified = true
          )
          OR lower(btrim(p_ride_category)) <> 'women driver'
        )
        AND EXISTS (
          SELECT 1
          FROM public.vehicles AS v
          WHERE v.driver_id = u.id
            AND v.is_verified = true
            AND (
              lower(btrim(p_ride_category)) = 'women driver'
              OR lower(btrim(COALESCE(v.vehicle_type::text, ''))) =
                lower(btrim(p_ride_category))
            )
        )
    );
$$;

REVOKE ALL ON FUNCTION public.driver_can_receive_ride_request(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_can_receive_ride_request(text)
  TO authenticated;

CREATE TABLE IF NOT EXISTS public.ride_driver_rejections (
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  rejected_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ride_id, driver_id)
);

CREATE INDEX IF NOT EXISTS idx_ride_driver_rejections_driver
  ON public.ride_driver_rejections (driver_id, rejected_at DESC);

ALTER TABLE public.ride_driver_rejections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_driver_rejections FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.ride_driver_rejections TO authenticated;

DROP POLICY IF EXISTS "ride_driver_rejections_select_own"
  ON public.ride_driver_rejections;
CREATE POLICY "ride_driver_rejections_select_own"
  ON public.ride_driver_rejections FOR SELECT
  TO authenticated
  USING (auth.uid() = driver_id);

DROP POLICY IF EXISTS "ride_driver_rejections_insert_eligible"
  ON public.ride_driver_rejections;
CREATE POLICY "ride_driver_rejections_insert_eligible"
  ON public.ride_driver_rejections FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = driver_id
    AND EXISTS (
      SELECT 1
      FROM public.rides AS ride
      WHERE ride.id = ride_id
        AND ride.status::text = 'pending'
        AND ride.driver_id IS NULL
        AND public.driver_can_receive_ride_request(
          COALESCE(ride.ride_category::text, ride.ride_type::text)
        )
    )
  );

DROP POLICY IF EXISTS "rides_select_passenger_or_driver" ON public.rides;
CREATE POLICY "rides_select_passenger_or_driver"
  ON public.rides FOR SELECT
  TO authenticated
  USING (
    auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status::text = 'pending'
      AND driver_id IS NULL
      AND public.driver_can_receive_ride_request(
        COALESCE(ride_category::text, ride_type::text)
      )
    )
  );

DROP POLICY IF EXISTS "rides_update_passenger_or_driver" ON public.rides;
CREATE POLICY "rides_update_passenger_or_driver"
  ON public.rides FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status::text = 'pending'
      AND driver_id IS NULL
      AND public.driver_can_receive_ride_request(
        COALESCE(ride_category::text, ride_type::text)
      )
    )
  )
  WITH CHECK (
    auth.uid() = passenger_id
    OR auth.uid() = driver_id
  );

DROP POLICY IF EXISTS "driver_locations_select_available_or_own"
  ON public.driver_locations;
CREATE POLICY "driver_locations_select_available_or_own"
  ON public.driver_locations FOR SELECT
  TO authenticated
  USING (
    auth.uid() = driver_id
    OR (
      is_online = true
      AND is_available = true
      AND updated_at >= now() - interval '15 minutes'
      AND EXISTS (
        SELECT 1
        FROM public.users AS passenger
        WHERE passenger.id = auth.uid()
          AND passenger.role::text = 'passenger'
          AND passenger.is_active = true
      )
    )
  );

CREATE OR REPLACE FUNCTION public.prevent_driver_vehicle_self_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL
       AND auth.uid() = NEW.driver_id
       AND NEW.is_verified = true THEN
      RAISE EXCEPTION 'Drivers cannot verify their own vehicles.';
    END IF;
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM OLD.driver_id THEN
    RETURN NEW;
  END IF;

  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN
    RAISE EXCEPTION 'A vehicle cannot be reassigned by its driver.';
  END IF;

  IF NEW.is_verified = true AND OLD.is_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Drivers cannot verify their own vehicles.';
  END IF;

  IF NEW.vehicle_type IS DISTINCT FROM OLD.vehicle_type
     OR NEW.make IS DISTINCT FROM OLD.make
     OR NEW.model IS DISTINCT FROM OLD.model
     OR NEW.color IS DISTINCT FROM OLD.color
     OR NEW.registration_number IS DISTINCT FROM OLD.registration_number THEN
    NEW.is_verified := false;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_driver_vehicle_self_verification()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prevent_driver_vehicle_self_verification()
  TO authenticated;

DROP TRIGGER IF EXISTS trg_prevent_driver_vehicle_self_verification
  ON public.vehicles;
CREATE TRIGGER trg_prevent_driver_vehicle_self_verification
  BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_driver_vehicle_self_verification();

CREATE OR REPLACE FUNCTION public.disable_driver_after_vehicle_unverified()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.is_verified = true AND NEW.is_verified IS DISTINCT FROM true
     AND NOT EXISTS (
       SELECT 1
       FROM public.vehicles AS remaining_vehicle
       WHERE remaining_vehicle.driver_id = NEW.driver_id
         AND remaining_vehicle.id <> NEW.id
         AND remaining_vehicle.is_verified = true
     ) THEN
    UPDATE public.driver_locations
    SET is_online = false,
        is_available = false
    WHERE driver_id = NEW.driver_id
      AND (is_online = true OR is_available = true);
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.disable_driver_after_vehicle_unverified()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disable_driver_after_vehicle_unverified()
  TO authenticated;

DROP TRIGGER IF EXISTS trg_disable_driver_after_vehicle_unverified
  ON public.vehicles;
CREATE TRIGGER trg_disable_driver_after_vehicle_unverified
  AFTER UPDATE OF is_verified ON public.vehicles
  FOR EACH ROW
  EXECUTE FUNCTION public.disable_driver_after_vehicle_unverified();

CREATE OR REPLACE FUNCTION public.prevent_driver_gender_change_after_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() = OLD.id
     AND OLD.role::text = 'driver'
     AND NEW.gender IS DISTINCT FROM OLD.gender
     AND (
       OLD.gender_verified = true
       OR EXISTS (
         SELECT 1
         FROM public.vehicles AS v
         WHERE v.driver_id = OLD.id
           AND v.is_verified = true
       )
     ) THEN
    RAISE EXCEPTION
      'Driver gender cannot be changed after vehicle verification; contact support.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_driver_gender_change_after_verification()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prevent_driver_gender_change_after_verification()
  TO authenticated;

DROP TRIGGER IF EXISTS trg_prevent_driver_gender_change_after_verification
  ON public.users;
CREATE TRIGGER trg_prevent_driver_gender_change_after_verification
  BEFORE UPDATE OF gender ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_driver_gender_change_after_verification();

CREATE OR REPLACE FUNCTION public.enforce_driver_location_eligibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role text;
  v_active boolean;
BEGIN
  IF pg_trigger_depth() <= 1 THEN
    IF NEW.latitude NOT BETWEEN -90 AND 90
       OR NEW.longitude NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'Driver GPS coordinates are invalid.';
    END IF;

    IF auth.uid() IS NOT NULL THEN
      NEW.updated_at := now();
    END IF;
  END IF;

  IF pg_trigger_depth() <= 1
     AND auth.uid() IS NOT NULL
     AND auth.uid() IS DISTINCT FROM NEW.driver_id
  THEN
    RAISE EXCEPTION 'Drivers may only update their own location.';
  END IF;

  IF pg_trigger_depth() <= 1
     AND (NEW.is_online = true OR NEW.is_available = true) THEN
    SELECT role::text, is_active
    INTO v_role, v_active
    FROM public.users
    WHERE id = NEW.driver_id;

    IF v_role::text IS DISTINCT FROM 'driver'
       OR v_active IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Only active drivers can go online.';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.vehicles AS v
      WHERE v.driver_id = NEW.driver_id
        AND v.is_verified = true
    ) THEN
      RAISE EXCEPTION 'A verified vehicle is required to go online.';
    END IF;
  END IF;

  IF pg_trigger_depth() <= 1 AND NEW.is_available = true AND (
    NEW.is_online IS DISTINCT FROM true
    OR EXISTS (
      SELECT 1
      FROM public.rides AS active_ride
      WHERE active_ride.driver_id = NEW.driver_id
        AND active_ride.status::text IN ('accepted', 'ongoing')
    )
  ) THEN
    RAISE EXCEPTION
      'A driver must be online and have no active ride to be available.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_driver_location_eligibility()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enforce_driver_location_eligibility()
  TO authenticated;

DROP TRIGGER IF EXISTS trg_enforce_driver_location_eligibility
  ON public.driver_locations;
CREATE TRIGGER trg_enforce_driver_location_eligibility
  BEFORE INSERT OR UPDATE ON public.driver_locations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_driver_location_eligibility();

DROP FUNCTION IF EXISTS public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision, integer, text
);

CREATE OR REPLACE FUNCTION public.get_nearby_available_drivers_for_category(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision DEFAULT 5.0,
  p_ride_category text DEFAULT NULL,
  p_stale_minutes integer DEFAULT 15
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
    u.id AS driver_id,
    u.full_name AS driver_name,
    u.gender::text AS driver_gender,
    v.vehicle_type::text AS vehicle_type,
    v.make AS vehicle_make,
    v.model AS vehicle_model,
    v.color AS vehicle_color,
    dl.latitude,
    dl.longitude,
    dl.updated_at,
    round(
      public.haversine_distance_km(p_lat, p_lng, dl.latitude, dl.longitude)::numeric,
      2
    )::double precision AS distance_km
  FROM public.driver_locations AS dl
  INNER JOIN public.users AS u ON u.id = dl.driver_id
  INNER JOIN LATERAL (
    SELECT veh.vehicle_type, veh.make, veh.model, veh.color
    FROM public.vehicles AS veh
    WHERE veh.driver_id = u.id
      AND veh.is_verified = true
      AND (
        lower(btrim(p_ride_category)) = 'women driver'
        OR lower(btrim(COALESCE(veh.vehicle_type::text, ''))) =
          lower(btrim(p_ride_category))
      )
    ORDER BY veh.updated_at DESC
    LIMIT 1
  ) AS v ON true
  WHERE auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.users AS passenger
      WHERE passenger.id = auth.uid()
        AND passenger.role::text = 'passenger'
        AND passenger.is_active = true
    )
    AND p_lat BETWEEN -90 AND 90
    AND p_lng BETWEEN -180 AND 180
    AND p_radius_km > 0
    AND p_radius_km <= 100
    AND p_stale_minutes BETWEEN 1 AND 60
    AND lower(btrim(COALESCE(p_ride_category, ''))) IN (
      'standard', 'women driver', 'premium', 'suv'
    )
    AND u.role::text = 'driver'
    AND u.is_active = true
    AND dl.is_online = true
    AND dl.is_available = true
    AND dl.updated_at >= now() - make_interval(mins => p_stale_minutes)
    AND public.haversine_distance_km(
      p_lat, p_lng, dl.latitude, dl.longitude
    ) <= p_radius_km
    AND (
      lower(btrim(p_ride_category)) <> 'women driver'
      OR (
        lower(btrim(COALESCE(u.gender::text, ''))) = 'female'
        AND u.gender_verified = true
      )
    )
  ORDER BY distance_km ASC;
$$;

REVOKE ALL ON FUNCTION public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision, text, integer
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision, text, integer
) TO authenticated;

CREATE OR REPLACE FUNCTION public.validate_ride_driver_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_driver_role text;
  v_driver_active boolean;
  v_driver_gender text;
  v_online boolean;
  v_available boolean;
  v_location_updated_at timestamptz;
  v_vehicle_type text;
  v_vehicle_verified boolean;
  v_category text;
BEGIN
  IF auth.uid() IS NULL
     OR OLD.status::text <> 'pending'
     OR NEW.status::text <> 'accepted' THEN
    RETURN NEW;
  END IF;

  IF NEW.driver_id IS DISTINCT FROM auth.uid() OR NEW.vehicle_id IS NULL THEN
    RAISE EXCEPTION 'A driver must assign themselves and an eligible vehicle to accept a ride.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.ride_driver_rejections AS rejection
    WHERE rejection.ride_id = NEW.id
      AND rejection.driver_id = NEW.driver_id
  ) THEN
    RAISE EXCEPTION 'A rejected booking cannot be accepted by the same driver.';
  END IF;

  PERFORM pg_advisory_xact_lock(
    pg_catalog.hashtext(NEW.driver_id::text)
  );
  IF EXISTS (
    SELECT 1
    FROM public.rides AS active_ride
    WHERE active_ride.driver_id = NEW.driver_id
      AND active_ride.id <> NEW.id
      AND active_ride.status::text IN ('accepted', 'ongoing')
  ) THEN
    RAISE EXCEPTION 'A driver can only accept one active ride at a time.';
  END IF;

  SELECT u.role::text, u.is_active, u.gender::text,
         dl.is_online, dl.is_available, dl.updated_at,
         v.vehicle_type::text, v.is_verified
  INTO v_driver_role, v_driver_active, v_driver_gender,
       v_online, v_available, v_location_updated_at,
       v_vehicle_type, v_vehicle_verified
  FROM public.users AS u
  LEFT JOIN public.driver_locations AS dl ON dl.driver_id = u.id
  LEFT JOIN public.vehicles AS v
    ON v.id = NEW.vehicle_id
   AND v.driver_id = u.id
  WHERE u.id = NEW.driver_id;

  IF v_driver_role IS DISTINCT FROM 'driver'
     OR v_driver_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Only active drivers can accept rides.';
  END IF;

  IF v_online IS DISTINCT FROM true
     OR v_available IS DISTINCT FROM true
     OR v_location_updated_at IS NULL
     OR v_location_updated_at < now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'A current online and available driver location is required.';
  END IF;

  IF v_vehicle_type IS NULL OR v_vehicle_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'The selected vehicle must belong to this driver and be verified.';
  END IF;

  v_category := lower(
    btrim(COALESCE(NEW.ride_category::text, NEW.ride_type::text, ''))
  );
  IF v_category NOT IN ('standard', 'women driver', 'premium', 'suv') THEN
    RAISE EXCEPTION 'This ride category is not supported by the driver portal.';
  END IF;

  IF v_category = 'women driver' THEN
    IF lower(btrim(COALESCE(v_driver_gender, ''))) <> 'female'
       OR NOT EXISTS (
         SELECT 1
         FROM public.users AS verified_driver
         WHERE verified_driver.id = NEW.driver_id
           AND verified_driver.gender_verified = true
       ) THEN
      RAISE EXCEPTION 'Women Driver rides require a verified female driver.';
    END IF;
  ELSIF lower(btrim(v_vehicle_type)) <> v_category THEN
    RAISE EXCEPTION 'The selected vehicle does not match this ride category.';
  END IF;

  UPDATE public.driver_locations
  SET is_available = false
  WHERE driver_id = NEW.driver_id
    AND is_online = true
    AND is_available = true
    AND updated_at >= now() - interval '15 minutes';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The driver is no longer online and available.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_ride_driver_assignment()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_ride_driver_assignment()
  TO authenticated;

DROP TRIGGER IF EXISTS trg_validate_ride_driver_assignment ON public.rides;
CREATE TRIGGER trg_validate_ride_driver_assignment
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_ride_driver_assignment();

CREATE OR REPLACE FUNCTION public.sync_driver_availability_after_ride()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.driver_id IS NULL
     OR NEW.status::text IS NOT DISTINCT FROM OLD.status::text THEN
    RETURN NEW;
  END IF;

  IF NEW.status::text IN ('accepted', 'ongoing') THEN
    UPDATE public.driver_locations
    SET is_available = false
    WHERE driver_id = NEW.driver_id;
  ELSIF NEW.status::text IN ('completed', 'cancelled') THEN
    UPDATE public.driver_locations AS dl
    SET is_available = (
      dl.is_online = true
      AND dl.updated_at >= now() - interval '15 minutes'
      AND NOT EXISTS (
        SELECT 1
        FROM public.rides AS active_ride
        WHERE active_ride.driver_id = NEW.driver_id
          AND active_ride.id <> NEW.id
          AND active_ride.status::text IN ('accepted', 'ongoing')
      )
    )
    WHERE dl.driver_id = NEW.driver_id;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_driver_availability_after_ride()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_driver_availability_after_ride()
  TO authenticated;

DROP TRIGGER IF EXISTS trg_sync_driver_availability_after_ride
  ON public.rides;
CREATE TRIGGER trg_sync_driver_availability_after_ride
  AFTER UPDATE OF status ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_driver_availability_after_ride();

CREATE OR REPLACE FUNCTION public.prevent_driver_payment_field_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() = OLD.driver_id THEN
    IF NEW.payment_method IS DISTINCT FROM OLD.payment_method THEN
      RAISE EXCEPTION 'Drivers cannot change a ride payment method.';
    END IF;

    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
       AND NOT (
         OLD.status::text = 'ongoing'
         AND NEW.status::text = 'completed'
         AND OLD.payment_method::text = 'cash'
         AND NEW.payment_status::text = 'paid'
       ) THEN
      RAISE EXCEPTION 'Drivers cannot change payment status.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_driver_payment_field_changes()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prevent_driver_payment_field_changes()
  TO authenticated;

DROP TRIGGER IF EXISTS trg_guard_driver_payment_fields ON public.rides;
CREATE TRIGGER trg_guard_driver_payment_fields
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_driver_payment_field_changes();

CREATE OR REPLACE FUNCTION public.get_driver_earnings_summary()
RETURNS TABLE (
  completed_rides bigint,
  paid_rides bigint,
  total_paid_fares numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    count(*) FILTER (WHERE r.status::text = 'completed')::bigint,
    count(*) FILTER (
      WHERE r.status::text = 'completed'
        AND r.payment_status::text = 'paid'
        AND r.final_fare IS NOT NULL
    )::bigint,
    COALESCE(
      sum(r.final_fare) FILTER (
        WHERE r.status::text = 'completed'
          AND r.payment_status::text = 'paid'
          AND r.final_fare IS NOT NULL
      ),
      0::numeric
    )
  FROM public.rides AS r
  WHERE r.driver_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.users AS u
      WHERE u.id = auth.uid()
        AND u.role::text = 'driver'
        AND u.is_active = true
    );
$$;

REVOKE ALL ON FUNCTION public.get_driver_earnings_summary()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_driver_earnings_summary()
  TO authenticated;

NOTIFY pgrst, 'reload schema';
