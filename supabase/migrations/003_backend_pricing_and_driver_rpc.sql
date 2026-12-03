-- Restore authoritative passenger pricing and the category-aware driver RPC.
-- Safe to apply repeatedly. Existing rides and fare history are retained.

DO $$
BEGIN
  IF to_regclass('public.rides') IS NULL
     OR to_regclass('public.users') IS NULL
     OR to_regclass('public.vehicles') IS NULL
     OR to_regclass('public.driver_locations') IS NULL
     OR to_regclass('public.ride_fare_configs') IS NULL THEN
    RAISE EXCEPTION
      'Required TrustGO tables are missing; apply the preceding migrations before this migration.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'driver_locations'
      AND column_name = 'is_available'
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'vehicles'
      AND column_name = 'is_verified'
  ) THEN
    RAISE EXCEPTION
      'The driver availability or vehicle verification schema does not match the TrustGO migration contract.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('users', 'id'),
        ('users', 'full_name'),
        ('users', 'gender'),
        ('users', 'role'),
        ('users', 'is_active'),
        ('vehicles', 'id'),
        ('vehicles', 'driver_id'),
        ('vehicles', 'vehicle_type'),
        ('vehicles', 'make'),
        ('vehicles', 'model'),
        ('vehicles', 'color'),
        ('vehicles', 'updated_at'),
        ('driver_locations', 'driver_id'),
        ('driver_locations', 'latitude'),
        ('driver_locations', 'longitude'),
        ('driver_locations', 'is_online'),
        ('driver_locations', 'updated_at'),
        ('ride_fare_configs', 'ride_category'),
        ('ride_fare_configs', 'ride_type'),
        ('ride_fare_configs', 'pricing_mode'),
        ('ride_fare_configs', 'base_fare'),
        ('ride_fare_configs', 'rate_per_km'),
        ('ride_fare_configs', 'description'),
        ('ride_fare_configs', 'sort_order'),
        ('ride_fare_configs', 'is_active'),
        ('ride_fare_configs', 'updated_at'),
        ('rides', 'status'),
        ('rides', 'ride_category'),
        ('rides', 'ride_type'),
        ('rides', 'driver_id'),
        ('rides', 'vehicle_id')
    ) AS expected(table_name, column_name)
    WHERE NOT EXISTS (
      SELECT 1
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = expected.table_name
        AND c.column_name = expected.column_name
    )
  ) THEN
    RAISE EXCEPTION
      'The existing TrustGO table columns do not match the backend migration contract.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('ride_category', 'text'),
        ('ride_type', 'text'),
        ('pricing_mode', 'text'),
        ('base_fare', 'numeric'),
        ('rate_per_km', 'numeric'),
        ('is_active', 'boolean'),
        ('sort_order', 'integer')
    ) AS expected(column_name, data_type)
    WHERE NOT EXISTS (
      SELECT 1
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = 'ride_fare_configs'
        AND c.column_name = expected.column_name
        AND c.data_type = expected.data_type
    )
  ) THEN
    RAISE EXCEPTION
      'public.ride_fare_configs has an unexpected column type; review the existing schema before applying this migration.';
  END IF;

  IF to_regprocedure(
    'public.haversine_distance_km(double precision,double precision,double precision,double precision)'
  ) IS NULL THEN
    RAISE EXCEPTION
      'Expected public.haversine_distance_km from migration 001 before applying this migration.';
  END IF;
END $$;

ALTER FUNCTION public.enforce_ride_booking_rules()
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.enforce_ride_update_rules()
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.get_nearby_available_drivers(
  double precision, double precision, double precision, integer
) SET search_path = pg_catalog, public;
ALTER FUNCTION public.get_ride_driver_details(uuid)
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.get_ride_passenger_details(uuid)
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.prevent_user_privilege_escalation()
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.require_verified_female_driver_for_women_ride()
  SET search_path = pg_catalog, public;

REVOKE ALL ON FUNCTION public.enforce_ride_booking_rules()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enforce_ride_booking_rules()
  TO authenticated;
REVOKE ALL ON FUNCTION public.enforce_ride_update_rules()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enforce_ride_update_rules()
  TO authenticated;
REVOKE ALL ON FUNCTION public.prevent_user_privilege_escalation()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prevent_user_privilege_escalation()
  TO authenticated;
REVOKE ALL ON FUNCTION public.require_verified_female_driver_for_women_ride()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.require_verified_female_driver_for_women_ride()
  TO authenticated;

UPDATE public.ride_fare_configs
SET is_active = false,
    updated_at = now()
WHERE ride_category NOT IN ('Standard', 'Women Driver', 'Premium', 'SUV')
  AND is_active = true;

INSERT INTO public.ride_fare_configs (
  ride_category,
  ride_type,
  pricing_mode,
  base_fare,
  rate_per_km,
  description,
  sort_order,
  is_active
)
VALUES
  ('Standard', 'Standard', 'dynamic', 100.00, 35.00, 'Affordable everyday ride.', 1, true),
  ('Women Driver', 'Women Driver', 'dynamic', 100.00, 35.00, 'Ride with a verified female driver.', 2, true),
  ('Premium', 'Premium', 'dynamic', 250.00, 60.00, 'Higher-quality and more comfortable vehicle.', 3, true),
  ('SUV', 'SUV', 'dynamic', 500.00, 80.00, 'Spacious vehicle for groups and extra luggage.', 4, true)
ON CONFLICT (ride_category) DO UPDATE SET
  ride_type = EXCLUDED.ride_type,
  pricing_mode = EXCLUDED.pricing_mode,
  base_fare = EXCLUDED.base_fare,
  rate_per_km = EXCLUDED.rate_per_km,
  description = EXCLUDED.description,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active,
  updated_at = now();

-- Remove earlier argument-order variants so PostgREST has one unambiguous contract.
DROP FUNCTION IF EXISTS public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision
);
DROP FUNCTION IF EXISTS public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision, integer
);
DROP FUNCTION IF EXISTS public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision, text
);
DROP FUNCTION IF EXISTS public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision, integer, text
);
DROP FUNCTION IF EXISTS public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision, text, integer
);

CREATE FUNCTION public.get_nearby_available_drivers_for_category(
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
    u.gender AS driver_gender,
    v.vehicle_type,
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
  LEFT JOIN LATERAL (
    SELECT veh.vehicle_type, veh.make, veh.model, veh.color, veh.is_verified
    FROM public.vehicles AS veh
    WHERE veh.driver_id = u.id
      AND (
        lower(p_ride_category) = 'women driver'
        OR lower(COALESCE(veh.vehicle_type, '')) = lower(p_ride_category)
      )
    ORDER BY veh.is_verified DESC, veh.updated_at DESC
    LIMIT 1
  ) AS v ON true
  WHERE auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.users AS passenger
      WHERE passenger.id = auth.uid()
        AND passenger.role = 'passenger'
        AND passenger.is_active = true
    )
    AND p_lat BETWEEN -90 AND 90
    AND p_lng BETWEEN -180 AND 180
    AND p_radius_km > 0
    AND p_radius_km <= 100
    AND p_stale_minutes BETWEEN 1 AND 60
    AND lower(COALESCE(p_ride_category, '')) IN (
      'standard', 'women driver', 'premium', 'suv'
    )
    AND u.role = 'driver'
    AND u.is_active = true
    AND dl.is_online = true
    AND dl.is_available = true
    AND dl.latitude BETWEEN -90 AND 90
    AND dl.longitude BETWEEN -180 AND 180
    AND dl.updated_at >= now() - make_interval(mins => p_stale_minutes)
    AND public.haversine_distance_km(
      p_lat, p_lng, dl.latitude, dl.longitude
    ) <= p_radius_km
    AND (
      lower(p_ride_category) = 'women driver'
      OR lower(COALESCE(v.vehicle_type, '')) = lower(p_ride_category)
    )
    AND (
      lower(p_ride_category) <> 'women driver'
      OR (
        lower(COALESCE(u.gender, '')) = 'female'
        AND v.is_verified = true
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
     OR OLD.status <> 'pending'
     OR NEW.status <> 'accepted' THEN
    RETURN NEW;
  END IF;

  IF NEW.driver_id IS DISTINCT FROM auth.uid() OR NEW.vehicle_id IS NULL THEN
    RAISE EXCEPTION 'A driver must assign themselves and an eligible vehicle to accept a ride.';
  END IF;

  PERFORM pg_advisory_xact_lock(
    pg_catalog.hashtext(NEW.driver_id::text)
  );
  IF EXISTS (
    SELECT 1
    FROM public.rides AS active_ride
    WHERE active_ride.driver_id = NEW.driver_id
      AND active_ride.id <> NEW.id
      AND active_ride.status IN ('accepted', 'ongoing')
  ) THEN
    RAISE EXCEPTION 'A driver can only accept one active ride at a time.';
  END IF;

  SELECT u.role, u.is_active, u.gender,
         dl.is_online, dl.is_available, dl.updated_at,
         v.vehicle_type, v.is_verified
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

  IF v_vehicle_type IS NULL THEN
    RAISE EXCEPTION 'The selected vehicle does not belong to this driver.';
  END IF;

  v_category := COALESCE(NEW.ride_category, NEW.ride_type);
  IF lower(COALESCE(v_category, '')) = 'women driver' THEN
    IF lower(COALESCE(v_driver_gender, '')) <> 'female'
       OR v_vehicle_verified IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Women Driver rides require an active female driver and a verified vehicle.';
    END IF;
  ELSIF lower(v_vehicle_type) <> lower(COALESCE(v_category, '')) THEN
    RAISE EXCEPTION 'The selected vehicle does not match this ride category.';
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

-- The legacy RPC does not accept a category; the app now uses the restricted RPC above.
REVOKE ALL ON FUNCTION public.get_nearby_available_drivers(
  double precision, double precision, double precision, integer
) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
