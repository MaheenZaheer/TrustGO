
-- ============================================================================
-- TrustGO Migration: Passenger Booking System, Fare Rules, Nearby Drivers & RLS
-- Execute this script in the Supabase Dashboard -> SQL Editor.
-- Designed to be idempotent and compatible with the existing TrustGO schema.
-- ============================================================================

-- 1. Ensure rides table has all required booking, fare, duration, and payment columns
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS ride_category text,
  ADD COLUMN IF NOT EXISTS estimated_duration_minutes integer,
  ADD COLUMN IF NOT EXISTS base_fare numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS additional_fare numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'cash',
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending';

-- Backfill ride_category from existing ride_type where missing
UPDATE public.rides
SET ride_category = COALESCE(ride_category, ride_type, 'Standard')
WHERE ride_category IS NULL;

-- Normalize any legacy 'requested' status rows to 'pending'
DO $$
DECLARE
  v_data_type text;
  v_udt_name text;
  v_udt_schema text;
  v_constraint record;
BEGIN
  SELECT c.data_type, c.udt_name, c.udt_schema
  INTO v_data_type, v_udt_name, v_udt_schema
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = 'rides'
    AND c.column_name = 'status';

  IF v_data_type IS NULL THEN
    RAISE EXCEPTION 'Expected public.rides.status before applying ride status rules.';
  ELSIF v_data_type = 'USER-DEFINED' THEN
    IF EXISTS (
      SELECT required.value
      FROM unnest(ARRAY['pending', 'accepted', 'ongoing', 'completed', 'cancelled'])
        AS required(value)
      WHERE NOT EXISTS (
        SELECT 1
        FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        JOIN pg_enum e ON e.enumtypid = t.oid
        WHERE n.nspname = v_udt_schema
          AND t.typname = v_udt_name
          AND e.enumlabel = required.value
      )
    ) THEN
      RAISE EXCEPTION
        'Ride status enum values are missing. Run and commit 000_ride_status_enum_values.sql before this migration.';
    END IF;
    UPDATE public.rides
    SET status = 'pending'
    WHERE status::text = 'requested';
  ELSE
    -- Status is text/varchar: replace any existing status check constraint cleanly
    FOR v_constraint IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.rides'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) ILIKE '%status%'
        AND conname NOT ILIKE '%payment_status%'
    LOOP
      EXECUTE format('ALTER TABLE public.rides DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
    END LOOP;

    UPDATE public.rides
    SET status = 'pending'
    WHERE status = 'requested';

    ALTER TABLE public.rides
      ADD CONSTRAINT rides_status_check
      CHECK (status IN ('pending', 'accepted', 'ongoing', 'completed', 'cancelled'));
  END IF;
END $$;

-- Payment method and payment status constraints
ALTER TABLE public.rides
  DROP CONSTRAINT IF EXISTS rides_payment_method_check;
ALTER TABLE public.rides
  ADD CONSTRAINT rides_payment_method_check
  CHECK (payment_method IN ('cash', 'card', 'wallet'));

ALTER TABLE public.rides
  DROP CONSTRAINT IF EXISTS rides_payment_status_check;
ALTER TABLE public.rides
  ADD CONSTRAINT rides_payment_status_check
  CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded'));

-- Ensure foreign keys exist on rides (skip if already created)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.rides'::regclass
      AND confrelid = 'public.users'::regclass
      AND pg_get_constraintdef(oid) ILIKE '%passenger_id%'
  ) THEN
    ALTER TABLE public.rides
      ADD CONSTRAINT rides_passenger_id_fkey
      FOREIGN KEY (passenger_id) REFERENCES public.users(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.rides'::regclass
      AND confrelid = 'public.users'::regclass
      AND pg_get_constraintdef(oid) ILIKE '%driver_id%'
  ) THEN
    ALTER TABLE public.rides
      ADD CONSTRAINT rides_driver_id_fkey
      FOREIGN KEY (driver_id) REFERENCES public.users(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.rides'::regclass
      AND confrelid = 'public.vehicles'::regclass
      AND pg_get_constraintdef(oid) ILIKE '%vehicle_id%'
  ) THEN
    ALTER TABLE public.rides
      ADD CONSTRAINT rides_vehicle_id_fkey
      FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Performance indexes on rides
CREATE INDEX IF NOT EXISTS idx_rides_passenger_created_at
  ON public.rides (passenger_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_rides_driver_status
  ON public.rides (driver_id, status);

CREATE INDEX IF NOT EXISTS idx_rides_status_created_at
  ON public.rides (status, created_at DESC);

-- 2. Configurable Ride Fare Rates Table
-- Only Premium and AC use dynamic distance pricing; all other categories keep fixed fares.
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
  ('Standard', 'Standard', 'fixed', 300.00, 0.00, 'Fixed fare everyday ride with a verified TrustGO driver', 1, true),
  ('Women Driver', 'Women Driver', 'fixed', 380.00, 0.00, 'Fixed fare ride with a verified female driver', 2, true),
  ('Premium', 'Premium', 'dynamic', 250.00, 60.00, 'Dynamic distance pricing with elevated comfort vehicles', 3, true),
  ('AC', 'AC', 'dynamic', 200.00, 50.00, 'Dynamic distance pricing with guaranteed air-conditioned cabin', 4, true),
  ('Comfort', 'Comfort', 'fixed', 450.00, 0.00, 'Preserved fixed fare spacious sedan option', 5, true),
  ('SUV', 'SUV', 'fixed', 650.00, 0.00, 'Preserved fixed fare SUV option for extra luggage or group travel', 6, true)
ON CONFLICT (ride_category) DO UPDATE SET
  ride_type = EXCLUDED.ride_type,
  pricing_mode = EXCLUDED.pricing_mode,
  base_fare = EXCLUDED.base_fare,
  rate_per_km = EXCLUDED.rate_per_km,
  description = EXCLUDED.description,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active,
  updated_at = now();

-- 3. Driver Live GPS Locations Table
CREATE TABLE IF NOT EXISTS public.driver_locations (
  driver_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  heading double precision NULL,
  is_online boolean NOT NULL DEFAULT false,
  is_available boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_driver_locations_active
  ON public.driver_locations (is_online, is_available, updated_at DESC);

-- 4. Geographic Distance Helper (Haversine in km)
CREATE OR REPLACE FUNCTION public.haversine_distance_km(
  lat1 double precision,
  lng1 double precision,
  lat2 double precision,
  lng2 double precision
)
RETURNS double precision
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT 6371.0 * 2.0 * asin(
    sqrt(
      least(
        1.0,
        power(sin(radians((lat2 - lat1) / 2.0)), 2) +
        cos(radians(lat1)) * cos(radians(lat2)) *
        power(sin(radians((lng2 - lng1) / 2.0)), 2)
      )
    )
  );
$$;

-- 5. Server/Database-Side Fare & Booking Validation Triggers
CREATE OR REPLACE FUNCTION public.enforce_ride_booking_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_auth_uid uuid := auth.uid();
  v_requested_category text;
  v_cfg public.ride_fare_configs%ROWTYPE;
  v_straight_km double precision;
  v_is_active_user boolean;
BEGIN
  -- Prevent passenger spoofing when called from an authenticated session
  IF v_auth_uid IS NOT NULL THEN
    IF NEW.passenger_id IS DISTINCT FROM v_auth_uid THEN
      RAISE EXCEPTION 'passenger_id must match the authenticated user.';
    END IF;

    SELECT u.is_active INTO v_is_active_user
    FROM public.users u
    WHERE u.id = v_auth_uid;

    IF v_is_active_user IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Your account is inactive or incomplete. Contact support.';
    END IF;
  END IF;

  -- Validate pickup & destination coordinates
  IF NEW.pickup_latitude IS NULL OR NEW.pickup_longitude IS NULL
     OR NEW.destination_latitude IS NULL OR NEW.destination_longitude IS NULL THEN
    RAISE EXCEPTION 'Pickup and destination coordinates are required.';
  END IF;

  IF NEW.pickup_latitude NOT BETWEEN -90 AND 90
     OR NEW.destination_latitude NOT BETWEEN -90 AND 90
     OR NEW.pickup_longitude NOT BETWEEN -180 AND 180
     OR NEW.destination_longitude NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'Invalid pickup or destination coordinates.';
  END IF;

  IF trim(COALESCE(NEW.pickup_address, '')) = ''
     OR trim(COALESCE(NEW.destination_address, '')) = '' THEN
    RAISE EXCEPTION 'Pickup and destination addresses are required.';
  END IF;

  -- Validate ride category against authoritative ride_fare_configs
  v_requested_category := COALESCE(NULLIF(trim(NEW.ride_category), ''), NULLIF(trim(NEW.ride_type), ''));
  IF v_requested_category IS NULL THEN
    RAISE EXCEPTION 'A valid ride category is required.';
  END IF;

  SELECT *
  INTO v_cfg
  FROM public.ride_fare_configs
  WHERE ride_category = v_requested_category
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or inactive ride category: %', v_requested_category;
  END IF;

  -- Validate distance_km against Haversine lower bound to prevent client tampering
  v_straight_km := public.haversine_distance_km(
    NEW.pickup_latitude,
    NEW.pickup_longitude,
    NEW.destination_latitude,
    NEW.destination_longitude
  );

  IF v_straight_km < 0.05 THEN
    RAISE EXCEPTION 'Pickup and destination must be at least 50 meters apart.';
  END IF;

  IF NEW.distance_km IS NULL OR NEW.distance_km <= 0 THEN
    RAISE EXCEPTION 'distance_km must be a positive number.';
  END IF;

  IF NEW.distance_km < (v_straight_km * 0.85) THEN
    RAISE EXCEPTION 'Reported route distance is inconsistent with pickup and destination coordinates.';
  END IF;

  -- Enforce trusted fare calculation rule:
  -- Only Premium and AC use dynamic distance pricing; all others keep fixed fare.
  NEW.ride_category := v_cfg.ride_category;
  NEW.ride_type := v_cfg.ride_type;
  NEW.base_fare := v_cfg.base_fare;

  IF v_cfg.pricing_mode = 'dynamic' THEN
    NEW.additional_fare := ROUND((NEW.distance_km::numeric * v_cfg.rate_per_km), 2);
    NEW.final_fare := ROUND((v_cfg.base_fare + NEW.additional_fare), 2);
  ELSE
    NEW.additional_fare := 0.00;
    NEW.final_fare := v_cfg.base_fare;
  END IF;

  NEW.estimated_fare := NEW.final_fare;

  -- Enforce safe initial booking state (cannot self-assign driver or fake payment/completion)
  NEW.driver_id := NULL;
  NEW.vehicle_id := NULL;
  NEW.status := 'pending';
  NEW.payment_method := COALESCE(NULLIF(trim(NEW.payment_method), ''), 'cash');
  NEW.payment_status := 'pending';
  NEW.requested_at := COALESCE(NEW.requested_at, now());
  NEW.created_at := COALESCE(NEW.created_at, now());
  NEW.updated_at := now();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_ride_booking_rules ON public.rides;
CREATE TRIGGER trg_enforce_ride_booking_rules
  BEFORE INSERT ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_ride_booking_rules();

CREATE OR REPLACE FUNCTION public.enforce_ride_update_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_auth_uid uuid := auth.uid();
  v_user_role text;
  v_user_active boolean;
  v_user_gender text;
BEGIN
  NEW.updated_at := now();

  -- Bypass strict auth-session checks only when executed by DB superuser/migration without auth.uid()
  IF v_auth_uid IS NULL THEN
    RETURN NEW;
  END IF;

  -- Immutable booking fields cannot be altered after creation
  IF NEW.passenger_id IS DISTINCT FROM OLD.passenger_id
     OR NEW.pickup_address IS DISTINCT FROM OLD.pickup_address
     OR NEW.pickup_latitude IS DISTINCT FROM OLD.pickup_latitude
     OR NEW.pickup_longitude IS DISTINCT FROM OLD.pickup_longitude
     OR NEW.destination_address IS DISTINCT FROM OLD.destination_address
     OR NEW.destination_latitude IS DISTINCT FROM OLD.destination_latitude
     OR NEW.destination_longitude IS DISTINCT FROM OLD.destination_longitude
     OR NEW.ride_category IS DISTINCT FROM OLD.ride_category
     OR NEW.ride_type IS DISTINCT FROM OLD.ride_type
     OR NEW.distance_km IS DISTINCT FROM OLD.distance_km
     OR NEW.base_fare IS DISTINCT FROM OLD.base_fare
     OR NEW.additional_fare IS DISTINCT FROM OLD.additional_fare
     OR NEW.estimated_fare IS DISTINCT FROM OLD.estimated_fare
     OR NEW.final_fare IS DISTINCT FROM OLD.final_fare THEN
    RAISE EXCEPTION 'Booking route, category, and fare fields cannot be modified after creation.';
  END IF;

  SELECT u.role, u.is_active, u.gender
  INTO v_user_role, v_user_active, v_user_gender
  FROM public.users u
  WHERE u.id = v_auth_uid;

  -- Passenger action: can only cancel their own pending or accepted ride
  IF v_auth_uid = OLD.passenger_id AND OLD.driver_id IS DISTINCT FROM v_auth_uid THEN
    IF NEW.driver_id IS DISTINCT FROM OLD.driver_id
       OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id
       OR NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
      RAISE EXCEPTION 'Passengers cannot modify driver assignment or payment status.';
    END IF;

    IF OLD.status IN ('pending', 'accepted') AND NEW.status = 'cancelled' THEN
      NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Passengers can only cancel pending or accepted rides.';
  END IF;

  -- Driver action: must be an active driver
  IF v_user_role IS DISTINCT FROM 'driver' OR v_user_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Only active drivers can accept or update ride statuses.';
  END IF;

  -- Accepting a pending ride
  IF OLD.status = 'pending' AND OLD.driver_id IS NULL THEN
    IF NEW.status <> 'accepted' OR NEW.driver_id IS DISTINCT FROM v_auth_uid THEN
      RAISE EXCEPTION 'Pending rides can only be accepted by assigning yourself as driver.';
    END IF;

    IF OLD.ride_type = 'Women Driver' AND LOWER(COALESCE(v_user_gender, '')) <> 'female' THEN
      RAISE EXCEPTION 'Only female drivers can accept Women Driver rides.';
    END IF;

    NEW.accepted_at := COALESCE(NEW.accepted_at, now());
    RETURN NEW;
  END IF;

  -- Updating an already-assigned ride
  IF OLD.driver_id IS DISTINCT FROM v_auth_uid THEN
    RAISE EXCEPTION 'You are not assigned to this ride.';
  END IF;

  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN
    RAISE EXCEPTION 'Assigned driver cannot be reassigned.';
  END IF;

  IF OLD.status = 'accepted' AND NEW.status = 'ongoing' THEN
    NEW.started_at := COALESCE(NEW.started_at, now());
    RETURN NEW;
  ELSIF OLD.status = 'ongoing' AND NEW.status = 'completed' THEN
    NEW.completed_at := COALESCE(NEW.completed_at, now());
    IF NEW.payment_method = 'cash' THEN
      NEW.payment_status := 'paid';
    END IF;
    RETURN NEW;
  ELSIF OLD.status IN ('accepted', 'ongoing') AND NEW.status = 'cancelled' THEN
    NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());
    RETURN NEW;
  ELSIF NEW.status = OLD.status THEN
    RETURN NEW;
  ELSE
    RAISE EXCEPTION 'Invalid ride status transition from % to %.', OLD.status, NEW.status;
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_ride_update_rules ON public.rides;
CREATE TRIGGER trg_enforce_ride_update_rules
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_ride_update_rules();

-- 6. Secure RPCs (Prevent exposing sensitive driver/passenger info before assignment)
CREATE OR REPLACE FUNCTION public.get_nearby_available_drivers(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision DEFAULT 5.0,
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
    SELECT veh.vehicle_type, veh.make, veh.model, veh.color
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
  ORDER BY distance_km ASC;
$$;

CREATE OR REPLACE FUNCTION public.get_ride_driver_details(p_ride_id uuid)
RETURNS TABLE (
  driver_id uuid,
  full_name text,
  phone text,
  gender text,
  vehicle_type text,
  make text,
  model text,
  color text,
  registration_number text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    u.id AS driver_id,
    u.full_name,
    u.phone,
    u.gender,
    v.vehicle_type,
    v.make,
    v.model,
    v.color,
    v.registration_number
  FROM public.rides r
  INNER JOIN public.users u ON u.id = r.driver_id
  LEFT JOIN LATERAL (
    SELECT veh.vehicle_type, veh.make, veh.model, veh.color, veh.registration_number
    FROM public.vehicles veh
    WHERE (r.vehicle_id IS NOT NULL AND veh.id = r.vehicle_id)
       OR veh.driver_id = u.id
    ORDER BY (veh.id = r.vehicle_id) DESC, veh.updated_at DESC
    LIMIT 1
  ) v ON true
  WHERE r.id = p_ride_id
    AND r.passenger_id = auth.uid()
    AND r.driver_id IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.get_ride_passenger_details(p_ride_id uuid)
RETURNS TABLE (
  passenger_id uuid,
  full_name text,
  phone text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    u.id AS passenger_id,
    u.full_name,
    u.phone
  FROM public.rides r
  INNER JOIN public.users u ON u.id = r.passenger_id
  WHERE r.id = p_ride_id
    AND r.driver_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.get_nearby_available_drivers(double precision, double precision, double precision, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_nearby_available_drivers(double precision, double precision, double precision, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.get_ride_driver_details(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_ride_driver_details(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.get_ride_passenger_details(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_ride_passenger_details(uuid) TO authenticated;

-- 7. Row Level Security (RLS) Policies
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_fare_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;

-- Users policies: users manage only their own row
DROP POLICY IF EXISTS "users_select_own" ON public.users;
CREATE POLICY "users_select_own"
  ON public.users FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "users_insert_own" ON public.users;
CREATE POLICY "users_insert_own"
  ON public.users FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = id
    AND role IN ('passenger', 'driver')
    AND is_active = true
  );

DROP POLICY IF EXISTS "users_update_own" ON public.users;
CREATE POLICY "users_update_own"
  ON public.users FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

CREATE OR REPLACE FUNCTION public.prevent_user_privilege_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() = OLD.id THEN
    IF NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'You cannot change your own role or account active status.';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_user_privilege_escalation ON public.users;
CREATE TRIGGER trg_prevent_user_privilege_escalation
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_user_privilege_escalation();

-- Ride fare configs: read-only for authenticated users
DROP POLICY IF EXISTS "ride_fare_configs_select_active" ON public.ride_fare_configs;
CREATE POLICY "ride_fare_configs_select_active"
  ON public.ride_fare_configs FOR SELECT
  TO authenticated
  USING (is_active = true);

-- Driver locations policies
DROP POLICY IF EXISTS "driver_locations_select_available_or_own" ON public.driver_locations;
CREATE POLICY "driver_locations_select_available_or_own"
  ON public.driver_locations FOR SELECT
  TO authenticated
  USING (
    auth.uid() = driver_id
    OR (is_online = true AND is_available = true)
  );

DROP POLICY IF EXISTS "driver_locations_insert_own" ON public.driver_locations;
CREATE POLICY "driver_locations_insert_own"
  ON public.driver_locations FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = driver_id
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND u.role = 'driver' AND u.is_active = true
    )
  );

DROP POLICY IF EXISTS "driver_locations_update_own" ON public.driver_locations;
CREATE POLICY "driver_locations_update_own"
  ON public.driver_locations FOR UPDATE
  TO authenticated
  USING (auth.uid() = driver_id)
  WITH CHECK (
    auth.uid() = driver_id
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND u.role = 'driver' AND u.is_active = true
    )
  );

DROP POLICY IF EXISTS "driver_locations_delete_own" ON public.driver_locations;
CREATE POLICY "driver_locations_delete_own"
  ON public.driver_locations FOR DELETE
  TO authenticated
  USING (auth.uid() = driver_id);

-- Vehicles policies: drivers manage their own vehicles
DROP POLICY IF EXISTS "vehicles_select_own" ON public.vehicles;
CREATE POLICY "vehicles_select_own"
  ON public.vehicles FOR SELECT
  TO authenticated
  USING (auth.uid() = driver_id);

DROP POLICY IF EXISTS "vehicles_insert_own" ON public.vehicles;
CREATE POLICY "vehicles_insert_own"
  ON public.vehicles FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = driver_id);

DROP POLICY IF EXISTS "vehicles_update_own" ON public.vehicles;
CREATE POLICY "vehicles_update_own"
  ON public.vehicles FOR UPDATE
  TO authenticated
  USING (auth.uid() = driver_id)
  WITH CHECK (auth.uid() = driver_id);

-- Rides policies
DROP POLICY IF EXISTS "rides_select_passenger_or_driver" ON public.rides;
CREATE POLICY "rides_select_passenger_or_driver"
  ON public.rides FOR SELECT
  TO authenticated
  USING (
    auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status = 'pending'
      AND driver_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = auth.uid() AND u.role = 'driver' AND u.is_active = true
      )
    )
  );

DROP POLICY IF EXISTS "rides_insert_passenger_own" ON public.rides;
CREATE POLICY "rides_insert_passenger_own"
  ON public.rides FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = passenger_id);

DROP POLICY IF EXISTS "rides_update_passenger_or_driver" ON public.rides;
CREATE POLICY "rides_update_passenger_or_driver"
  ON public.rides FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status = 'pending'
      AND driver_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = auth.uid() AND u.role = 'driver' AND u.is_active = true
      )
    )
  )
  WITH CHECK (
    auth.uid() = passenger_id
    OR auth.uid() = driver_id
  );

-- 8. Enable Supabase Realtime for rides and driver_locations
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'rides'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.rides;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'driver_locations'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.driver_locations;
    END IF;
  END IF;
END $$;
