-- Passenger-only fare and Women Driver eligibility changes.
-- Existing rides and fare rows are retained; legacy categories remain readable.

ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS rate_per_km numeric(10, 2);

DO $$
DECLARE
  v_data_type text;
  v_udt_name text;
  v_udt_schema text;
  v_enum_values text[];
  v_constraint_definition text;
  v_constraint_expression text;
  v_allowed_values text;
BEGIN
  SELECT data_type, udt_name, udt_schema
  INTO v_data_type, v_udt_name, v_udt_schema
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'rides'
    AND column_name = 'ride_type';

  IF v_data_type IS NULL THEN
    RAISE EXCEPTION 'Expected public.rides.ride_type; cannot safely apply passenger ride-type values.';
  END IF;

  IF v_data_type = 'USER-DEFINED' THEN
    SELECT array_agg(e.enumlabel ORDER BY e.enumsortorder)
    INTO v_enum_values
    FROM pg_type t
    JOIN pg_enum e ON e.enumtypid = t.oid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = v_udt_schema
      AND t.typname = v_udt_name;

    RAISE NOTICE 'Existing rides.ride_type enum values: %', v_enum_values;

    FOREACH v_constraint_expression IN ARRAY
      ARRAY['Standard', 'Women Driver', 'Premium', 'SUV']
    LOOP
      IF NOT (v_constraint_expression = ANY(COALESCE(v_enum_values, ARRAY[]::text[]))) THEN
        RAISE EXCEPTION
          'Ride type enum value % is missing. Run and commit 000_ride_type_enum_values.sql before this migration.',
          v_constraint_expression;
      END IF;
    END LOOP;
  ELSIF v_data_type IN ('text', 'character varying', 'character') THEN
    SELECT pg_get_constraintdef(c.oid)
    INTO v_constraint_definition
    FROM pg_constraint c
    WHERE c.conrelid = 'public.rides'::regclass
      AND c.conname = 'rides_ride_type_check'
      AND c.contype = 'c';

    IF v_constraint_definition IS NOT NULL THEN
      RAISE NOTICE 'Existing rides_ride_type_check: %', v_constraint_definition;
      v_constraint_expression := substring(
        v_constraint_definition
        FROM 8
        FOR char_length(v_constraint_definition) - 8
      );

      ALTER TABLE public.rides
        DROP CONSTRAINT rides_ride_type_check;

      EXECUTE format(
        'ALTER TABLE public.rides ADD CONSTRAINT rides_ride_type_check ' ||
        'CHECK (CASE WHEN ride_type IS NULL THEN (%1$s) ELSE ((%1$s) OR ' ||
        'ride_type IN (''Standard'', ''Women Driver'', ''Premium'', ''SUV'')) END)',
        v_constraint_expression
      );
    ELSE
      SELECT string_agg(quote_literal(value), ', ' ORDER BY value)
      INTO v_allowed_values
      FROM (
        SELECT DISTINCT ride_type AS value
        FROM public.rides
        WHERE ride_type IS NOT NULL
        UNION
        SELECT unnest(ARRAY['Standard', 'Women Driver', 'Premium', 'SUV'])
      ) existing_and_passenger_categories;

      EXECUTE format(
        'ALTER TABLE public.rides ADD CONSTRAINT rides_ride_type_check ' ||
        'CHECK (ride_type IS NULL OR ride_type IN (%s))',
        v_allowed_values
      );
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported public.rides.ride_type type: %', v_data_type;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.ride_fare_configs (
  ride_category text PRIMARY KEY,
  ride_type text NOT NULL,
  pricing_mode text NOT NULL CHECK (pricing_mode IN ('fixed', 'dynamic')),
  base_fare numeric(10, 2) NOT NULL CHECK (base_fare >= 0),
  rate_per_km numeric(10, 2) NOT NULL DEFAULT 0 CHECK (rate_per_km >= 0),
  description text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE
  v_existing_configs jsonb;
BEGIN
  SELECT jsonb_agg(to_jsonb(c) ORDER BY c.ride_category)
  INTO v_existing_configs
  FROM public.ride_fare_configs c;

  RAISE NOTICE 'Existing ride_fare_configs before passenger pricing update: %',
    COALESCE(v_existing_configs, '[]'::jsonb);
END $$;

UPDATE public.rides r
SET rate_per_km = COALESCE((
  SELECT c.rate_per_km
  FROM public.ride_fare_configs c
  WHERE c.ride_category = COALESCE(r.ride_category, r.ride_type)
), 0)
WHERE r.rate_per_km IS NULL;

ALTER TABLE public.rides
  ALTER COLUMN rate_per_km SET DEFAULT 0,
  ALTER COLUMN rate_per_km SET NOT NULL;

UPDATE public.ride_fare_configs
SET is_active = false,
    updated_at = now()
WHERE ride_category NOT IN ('Standard', 'Women Driver', 'Premium', 'SUV');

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

CREATE OR REPLACE FUNCTION public.snapshot_ride_rate_per_km()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  SELECT c.rate_per_km
  INTO NEW.rate_per_km
  FROM public.ride_fare_configs c
  WHERE c.ride_category = NEW.ride_category
    AND c.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active fare configuration exists for ride category %.', NEW.ride_category;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_snapshot_ride_rate_per_km ON public.rides;
CREATE TRIGGER trg_snapshot_ride_rate_per_km
  BEFORE INSERT ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.snapshot_ride_rate_per_km();

CREATE OR REPLACE FUNCTION public.prevent_ride_rate_per_km_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.rate_per_km IS DISTINCT FROM OLD.rate_per_km THEN
    RAISE EXCEPTION 'The ride rate per kilometre cannot be modified after booking.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_ride_rate_per_km_update ON public.rides;
CREATE TRIGGER trg_prevent_ride_rate_per_km_update
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_ride_rate_per_km_update();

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
         AND lower(COALESCE(u.gender, '')) = 'female'
     ) THEN
    RAISE EXCEPTION 'Women Driver rides require an active female driver and their verified vehicle.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_require_verified_female_driver ON public.rides;
CREATE TRIGGER trg_require_verified_female_driver
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.require_verified_female_driver_for_women_ride();

CREATE OR REPLACE FUNCTION public.get_nearby_available_drivers_for_category(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision DEFAULT 5.0,
  p_stale_minutes integer DEFAULT 15,
  p_ride_category text DEFAULT NULL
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
    COALESCE(v.vehicle_type, 'Standard') AS vehicle_type,
    v.make AS vehicle_make,
    v.model AS vehicle_model,
    v.color AS vehicle_color,
    dl.latitude,
    dl.longitude,
    dl.updated_at,
    ROUND(
      public.haversine_distance_km(p_lat, p_lng, dl.latitude, dl.longitude)::numeric,
      2
    )::double precision AS distance_km
  FROM public.driver_locations dl
  INNER JOIN public.users u ON u.id = dl.driver_id
  LEFT JOIN LATERAL (
    SELECT veh.vehicle_type, veh.make, veh.model, veh.color, veh.is_verified
    FROM public.vehicles veh
    WHERE veh.driver_id = u.id
    ORDER BY veh.is_verified DESC, veh.updated_at DESC
    LIMIT 1
  ) v ON true
  WHERE auth.uid() IS NOT NULL
    AND u.role = 'driver'
    AND u.is_active = true
    AND dl.is_online = true
    AND dl.is_available = true
    AND dl.latitude BETWEEN -90 AND 90
    AND dl.longitude BETWEEN -180 AND 180
    AND dl.updated_at >= now() - make_interval(mins => GREATEST(1, p_stale_minutes))
    AND public.haversine_distance_km(p_lat, p_lng, dl.latitude, dl.longitude) <= GREATEST(0.5, p_radius_km)
    AND (
      lower(COALESCE(p_ride_category, '')) <> 'women driver'
      OR (
        lower(COALESCE(u.gender, '')) = 'female'
        AND v.is_verified = true
      )
    )
  ORDER BY distance_km ASC;
$$;

REVOKE ALL ON FUNCTION public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision, integer, text
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision, integer, text
) TO authenticated;
