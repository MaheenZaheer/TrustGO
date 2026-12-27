-- Live-safe fix for ride PIN, journey share, location policy, and shared journey RPCs.
-- Based on 012_pin_share_and_location_hardening.sql, with guards for live schema differences.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
SET search_path = pg_catalog, extensions, public;

-- 1. Ride PIN columns
ALTER TABLE public.ride_pins
  ADD COLUMN IF NOT EXISTS pin_hash text,
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz;

-- Backfill pin_hash from pin_code only if pin_code exists.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'ride_pins'
      AND column_name = 'pin_code'
  ) THEN
    UPDATE public.ride_pins
    SET pin_hash = crypt(pin_code, gen_salt('bf', 12))
    WHERE pin_hash IS NULL;
  END IF;
END;
$$;

-- Set pin_hash NOT NULL only after backfill.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'ride_pins'
      AND column_name = 'pin_hash'
      AND is_nullable = 'YES'
  ) THEN
    ALTER TABLE public.ride_pins
      ALTER COLUMN pin_hash SET NOT NULL;
  END IF;
END;
$$;

-- Drop pin_code only if it exists.
ALTER TABLE public.ride_pins
  DROP COLUMN IF EXISTS pin_code;

-- Add the attempt count check only if it does not exist.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ride_pins_attempt_count_check'
      AND conrelid = 'public.ride_pins'::regclass
  ) THEN
    ALTER TABLE public.ride_pins
      ADD CONSTRAINT ride_pins_attempt_count_check
        CHECK (attempt_count BETWEEN 0 AND 5);
  END IF;
END;
$$;

REVOKE ALL ON TABLE public.ride_pins FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "ride_pins_select_passenger_own" ON public.ride_pins;
DROP POLICY IF EXISTS "ride_pins_insert_passenger_own" ON public.ride_pins;

-- 2. Ride PIN functions
CREATE OR REPLACE FUNCTION public.create_ride_pin(
  p_ride_id uuid,
  p_pin text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
DECLARE
  v_status text;
  v_rows integer;
BEGIN
  IF auth.uid() IS NULL OR p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'A valid passenger and ride PIN are required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT status::text INTO v_status
  FROM public.rides
  WHERE id = p_ride_id
    AND passenger_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_status NOT IN ('pending', 'accepted') THEN
    RAISE EXCEPTION 'The passenger does not own an active ride.'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.ride_pins
    WHERE ride_id = p_ride_id
      AND passenger_id = auth.uid()
      AND verified_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'The Ride PIN has already been verified.'
      USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.ride_pins (
    ride_id, passenger_id, pin_hash, attempt_count, locked_until, verified_at
  )
  VALUES (
    p_ride_id, auth.uid(), crypt(p_pin, gen_salt('bf', 12)), 0, NULL, NULL
  )
  ON CONFLICT (ride_id) DO UPDATE
  SET pin_hash = EXCLUDED.pin_hash,
      attempt_count = 0,
      locked_until = NULL,
      verified_at = NULL,
      created_at = now()
  WHERE public.ride_pins.passenger_id = auth.uid()
    AND public.ride_pins.verified_at IS NULL
    AND (
      public.ride_pins.locked_until IS NULL
      OR public.ride_pins.locked_until <= now()
    );

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'The PIN cannot be changed while it is verified or locked.'
      USING ERRCODE = '55P03';
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_ride_pin(
  p_ride_id uuid,
  p_pin text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
DECLARE
  v_pin_hash text;
  v_attempt_count integer;
  v_locked_until timestamptz;
  v_verified_at timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT rp.pin_hash, rp.attempt_count, rp.locked_until, rp.verified_at
  INTO v_pin_hash, v_attempt_count, v_locked_until, v_verified_at
  FROM public.ride_pins AS rp
  JOIN public.rides AS r ON r.id = rp.ride_id
  WHERE rp.ride_id = p_ride_id
    AND r.driver_id = auth.uid()
    AND r.status::text = 'accepted'
  FOR UPDATE OF rp;

  IF NOT FOUND OR v_locked_until > now() THEN
    RETURN false;
  END IF;
  IF v_verified_at IS NOT NULL THEN
    RETURN true;
  END IF;
  IF v_locked_until IS NOT NULL THEN
    UPDATE public.ride_pins
    SET attempt_count = 0, locked_until = NULL
    WHERE ride_id = p_ride_id;
    v_attempt_count := 0;
  END IF;

  IF p_pin ~ '^[0-9]{4}$'
     AND crypt(p_pin, v_pin_hash) = v_pin_hash THEN
    UPDATE public.ride_pins
    SET verified_at = now()
    WHERE ride_id = p_ride_id;
    RETURN true;
  END IF;

  UPDATE public.ride_pins
  SET attempt_count = least(attempt_count + 1, 5),
      locked_until = CASE
        WHEN attempt_count + 1 >= 5 THEN now() + interval '15 minutes'
        ELSE NULL
      END
  WHERE ride_id = p_ride_id;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.create_ride_pin(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ride_pin(uuid, text)
  TO authenticated;

REVOKE ALL ON FUNCTION public.verify_ride_pin(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_ride_pin(uuid, text)
  TO authenticated;

-- 3. Journey share columns and functions
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS share_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS share_revoked_at timestamptz;

UPDATE public.rides
SET share_token = NULL
WHERE share_token IS NOT NULL
  AND share_expires_at IS NULL;

CREATE OR REPLACE FUNCTION public.create_ride_share(
  p_ride_id uuid
)
RETURNS TABLE (share_token text, share_expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
DECLARE
  v_token text;
  v_expires_at timestamptz := now() + interval '24 hours';
  v_status text;
  v_existing_token text;
  v_existing_expiry timestamptz;
  v_revoked_at timestamptz;
BEGIN
  IF auth.uid() IS NULL
     OR p_ride_id IS NULL THEN
    RAISE EXCEPTION 'An authenticated passenger and ride are required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT status::text, r.share_token, r.share_expires_at, r.share_revoked_at
  INTO v_status, v_existing_token, v_existing_expiry, v_revoked_at
  FROM public.rides
  AS r
  WHERE id = p_ride_id
    AND passenger_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_status NOT IN ('pending', 'accepted', 'ongoing') THEN
    RAISE EXCEPTION 'The passenger does not own a shareable active ride.'
      USING ERRCODE = '42501';
  END IF;

  IF v_existing_token IS NOT NULL
     AND v_existing_expiry > now()
     AND v_revoked_at IS NULL THEN
    RETURN QUERY SELECT v_existing_token, v_existing_expiry;
    RETURN;
  END IF;

  v_token := translate(
    rtrim(encode(gen_random_bytes(24), 'base64'), '='),
    '+/',
    '-_'
  );
  v_expires_at := now() + interval '24 hours';

  UPDATE public.rides
  SET share_token = v_token,
      share_expires_at = v_expires_at,
      share_revoked_at = NULL
  WHERE id = p_ride_id
    AND passenger_id = auth.uid();

  RETURN QUERY SELECT v_token, v_expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_ride_share(p_ride_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
BEGIN
  UPDATE public.rides
  SET share_revoked_at = now()
  WHERE id = p_ride_id
    AND passenger_id = auth.uid()
    AND share_token IS NOT NULL
    AND auth.uid() IS NOT NULL;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.create_ride_share(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ride_share(uuid)
  TO authenticated;
REVOKE ALL ON FUNCTION public.revoke_ride_share(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_ride_share(uuid)
  TO authenticated;

-- 4. Shared journey lookup
CREATE OR REPLACE FUNCTION public.get_shared_journey(p_token text)
RETURNS TABLE (
  ride_id uuid,
  status text,
  ride_category text,
  pickup_address text,
  pickup_latitude double precision,
  pickup_longitude double precision,
  destination_address text,
  destination_latitude double precision,
  destination_longitude double precision,
  driver_first_name text,
  vehicle_summary text,
  latest_latitude double precision,
  latest_longitude double precision,
  latest_location_at timestamptz,
  active_sos boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
  SELECT
    r.id,
    r.status::text,
    COALESCE(r.ride_category::text, r.ride_type::text),
    r.pickup_address,
    r.pickup_latitude,
    r.pickup_longitude,
    r.destination_address,
    r.destination_latitude,
    r.destination_longitude,
    split_part(COALESCE(d.full_name, ''), ' ', 1),
    concat_ws(' ', v.color, v.make, v.model),
    COALESCE(pt.latitude, dl.latitude),
    COALESCE(pt.longitude, dl.longitude),
    COALESCE(pt.created_at, dl.updated_at),
    EXISTS (
      SELECT 1 FROM public.sos_incidents AS s
      WHERE s.ride_id = r.id AND s.status = 'active'
    )
  FROM public.rides AS r
  LEFT JOIN public.users AS d ON d.id = r.driver_id
  LEFT JOIN public.vehicles AS v ON v.id = r.vehicle_id
  LEFT JOIN public.driver_locations AS dl ON dl.driver_id = r.driver_id
  LEFT JOIN LATERAL (
    SELECT p.latitude, p.longitude, p.created_at
    FROM public.ride_location_points AS p
    WHERE p.ride_id = r.id
    ORDER BY p.created_at DESC
    LIMIT 1
  ) AS pt ON true
  WHERE r.share_token = btrim(COALESCE(p_token, ''))
    AND r.share_token IS NOT NULL
    AND r.share_revoked_at IS NULL
    AND r.share_expires_at > now();
$$;

REVOKE ALL ON FUNCTION public.get_shared_journey(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_journey(text) TO anon, authenticated;

-- 5. Location insert policy: update only if the old policy exists
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ride_location_points'
      AND policyname = 'ride_location_points_insert_participant'
  ) THEN
    DROP POLICY IF EXISTS "ride_location_points_insert_participant"
      ON public.ride_location_points;
    CREATE POLICY "ride_location_points_insert_assigned_driver"
      ON public.ride_location_points FOR INSERT
      TO authenticated
      WITH CHECK (
        auth.uid() = recorded_by
        AND EXISTS (
          SELECT 1
          FROM public.rides AS r
          WHERE r.id = ride_id
            AND r.driver_id = auth.uid()
            AND r.status::text IN ('accepted', 'ongoing')
        )
      );
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
