-- ============================================================================
-- TrustGO Complete Database Repair Script (Consolidated, Forward-Only)
-- Target file: supabase/repair/trustgo_complete_database_repair.sql
--
-- Execution:
--   Copy and execute this entire script once in the Supabase SQL Editor.
--   Runs inside a single transaction (BEGIN ... COMMIT).
--   Preserves all existing users, rides, SOS incidents, notifications,
--   vehicles, and verification applications.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. PRECONDITION CHECKS
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text := '';
BEGIN
  IF to_regclass('auth.users') IS NULL THEN
    v_missing := v_missing || 'auth.users, ';
  END IF;
  IF to_regclass('public.users') IS NULL THEN
    v_missing := v_missing || 'public.users, ';
  END IF;
  IF to_regclass('public.rides') IS NULL THEN
    v_missing := v_missing || 'public.rides, ';
  END IF;
  IF to_regclass('public.vehicles') IS NULL THEN
    v_missing := v_missing || 'public.vehicles, ';
  END IF;
  IF to_regclass('public.driver_verification_applications') IS NULL THEN
    v_missing := v_missing || 'public.driver_verification_applications, ';
  END IF;

  IF v_missing <> '' THEN
    RAISE EXCEPTION 'Missing essential TrustGO base tables: %', rtrim(v_missing, ', ');
  END IF;
END;
$$;

-- Ensure public.driver_locations exists (safe if migration 001 did not create it)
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

ALTER TABLE public.driver_locations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_locations FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.driver_locations TO authenticated;

DROP POLICY IF EXISTS "driver_locations_select_available_or_own" ON public.driver_locations;
CREATE POLICY "driver_locations_select_available_or_own"
  ON public.driver_locations FOR SELECT TO authenticated
  USING (
    auth.uid() = driver_id
    OR (is_online = true AND is_available = true)
  );

DROP POLICY IF EXISTS "driver_locations_insert_own" ON public.driver_locations;
CREATE POLICY "driver_locations_insert_own"
  ON public.driver_locations FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = driver_id
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND u.role::text = 'driver' AND u.is_active = true
    )
  );

DROP POLICY IF EXISTS "driver_locations_update_own" ON public.driver_locations;
CREATE POLICY "driver_locations_update_own"
  ON public.driver_locations FOR UPDATE TO authenticated
  USING (auth.uid() = driver_id)
  WITH CHECK (
    auth.uid() = driver_id
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND u.role::text = 'driver' AND u.is_active = true
    )
  );

DROP POLICY IF EXISTS "driver_locations_delete_own" ON public.driver_locations;
CREATE POLICY "driver_locations_delete_own"
  ON public.driver_locations FOR DELETE TO authenticated
  USING (auth.uid() = driver_id);

-- ----------------------------------------------------------------------------
-- 1. AUTHENTICATION PROFILE BACKFILL & TRIGGER
-- ----------------------------------------------------------------------------
INSERT INTO public.users (
  id, email, full_name, phone, role, gender, is_active, created_at, updated_at
)
SELECT
  profile.id, profile.email, profile.full_name, profile.phone,
  profile.role, profile.gender, profile.is_active,
  profile.created_at, profile.updated_at
FROM auth.users AS auth_user
CROSS JOIN LATERAL jsonb_populate_record(
  NULL::public.users,
  jsonb_build_object(
    'id', auth_user.id,
    'email', COALESCE(auth_user.email, ''),
    'full_name', COALESCE(
      NULLIF(btrim(auth_user.raw_user_meta_data ->> 'full_name'), ''),
      split_part(COALESCE(auth_user.email, ''), '@', 1)
    ),
    'phone', CASE
      WHEN COALESCE(auth_user.raw_user_meta_data ->> 'phone', '') LIKE '%@%' THEN ''
      ELSE COALESCE(auth_user.raw_user_meta_data ->> 'phone', '')
    END,
    'role', CASE
      WHEN auth_user.raw_app_meta_data ->> 'role' IN ('admin', 'driver')
        THEN auth_user.raw_app_meta_data ->> 'role'
      ELSE 'passenger'
    END,
    'gender', NULLIF(auth_user.raw_user_meta_data ->> 'gender', ''),
    'is_active', true,
    'created_at', now(),
    'updated_at', now()
  )
) AS profile
WHERE NOT EXISTS (
  SELECT 1 FROM public.users AS existing WHERE existing.id = auth_user.id
)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.create_profile_for_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
  v_phone text;
BEGIN
  v_role := CASE
    WHEN NEW.raw_app_meta_data ->> 'role' IN ('admin', 'driver')
      THEN NEW.raw_app_meta_data ->> 'role'
    ELSE 'passenger'
  END;

  v_phone := COALESCE(NEW.raw_user_meta_data ->> 'phone', '');
  IF v_phone LIKE '%@%' THEN
    v_phone := '';
  END IF;

  INSERT INTO public.users (
    id, email, full_name, phone, role, gender, is_active, created_at, updated_at
  )
  SELECT profile.id, profile.email, profile.full_name, profile.phone,
         profile.role, profile.gender, profile.is_active,
         profile.created_at, profile.updated_at
  FROM jsonb_populate_record(
    NULL::public.users,
    jsonb_build_object(
      'id', NEW.id,
      'email', COALESCE(NEW.email, ''),
      'full_name', COALESCE(
        NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
        split_part(COALESCE(NEW.email, ''), '@', 1)
      ),
      'phone', v_phone,
      'role', v_role,
      'gender', NULLIF(NEW.raw_user_meta_data ->> 'gender', ''),
      'is_active', true,
      'created_at', now(),
      'updated_at', now()
    )
  ) AS profile
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.create_profile_for_auth_user()
  FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger AS trigger_row
    WHERE trigger_row.tgrelid = 'auth.users'::regclass
      AND NOT trigger_row.tgisinternal
      AND trigger_row.tgfoid = 'public.create_profile_for_auth_user()'::regprocedure
  ) THEN
    IF EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgrelid = 'auth.users'::regclass
        AND tgname = 'on_auth_user_created_create_profile'
        AND NOT tgisinternal
    ) THEN
      DROP TRIGGER on_auth_user_created_create_profile ON auth.users;
    END IF;

    EXECUTE 'CREATE TRIGGER on_auth_user_created_create_profile
      AFTER INSERT ON auth.users
      FOR EACH ROW EXECUTE FUNCTION public.create_profile_for_auth_user()';
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. ADMIN AUTHORIZATION HELPER
-- ----------------------------------------------------------------------------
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

REVOKE ALL ON FUNCTION public.is_driver_verification_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_driver_verification_admin() TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. ISOLATED USER NOTIFICATIONS INBOX (public.user_notifications)
--    Keeps business-oriented public.notifications untouched.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  ride_id uuid NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  link text NULL,
  is_read boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_notifications
  ADD COLUMN IF NOT EXISTS ride_id uuid NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS link text NULL,
  ADD COLUMN IF NOT EXISTS is_read boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_user_notifications_user_created
  ON public.user_notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_notifications_ride_created
  ON public.user_notifications (ride_id, created_at DESC)
  WHERE ride_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_notifications_sos_dedupe
  ON public.user_notifications (user_id, (metadata ->> 'incident_id'))
  WHERE type = 'sos_admin_emergency' AND metadata ? 'incident_id';
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_notifications_ride_request_dedupe
  ON public.user_notifications (user_id, ride_id)
  WHERE type = 'ride_request' AND ride_id IS NOT NULL;

ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_notifications TO authenticated;
GRANT INSERT (user_id, ride_id, type, title, message, link, metadata)
  ON public.user_notifications TO authenticated;
GRANT UPDATE (is_read) ON public.user_notifications TO authenticated;

DROP POLICY IF EXISTS "user_notifications_select_own" ON public.user_notifications;
CREATE POLICY "user_notifications_select_own"
  ON public.user_notifications FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_notifications_insert_related" ON public.user_notifications;
CREATE POLICY "user_notifications_insert_related"
  ON public.user_notifications FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.users AS actor
      WHERE actor.id = auth.uid()
        AND actor.is_active = true
        AND actor.role::text IN ('passenger', 'driver', 'admin')
    )
    AND (
      (user_id = auth.uid() AND (
        ride_id IS NULL OR EXISTS (
          SELECT 1 FROM public.rides AS ride_row
          WHERE ride_row.id = ride_id
            AND (ride_row.passenger_id = auth.uid() OR ride_row.driver_id = auth.uid())
        )
      ))
      OR EXISTS (
        SELECT 1 FROM public.rides AS ride_row
        WHERE ride_row.id = ride_id
          AND (ride_row.passenger_id = auth.uid() OR ride_row.driver_id = auth.uid())
          AND user_id IN (ride_row.passenger_id, ride_row.driver_id)
      )
    )
  );

DROP POLICY IF EXISTS "user_notifications_update_own" ON public.user_notifications;
CREATE POLICY "user_notifications_update_own"
  ON public.user_notifications FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 4. SOS INCIDENTS, SAFETY ALERTS & ATOMIC ADMIN DELIVERY
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sos_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  message text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'acknowledged', 'resolved')),
  acknowledged_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Repair legacy sos_incidents schemas without losing existing rows
ALTER TABLE public.sos_incidents
  ADD COLUMN IF NOT EXISTS ride_id uuid NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS reporter_id uuid NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS latitude double precision,
  ADD COLUMN IF NOT EXISTS longitude double precision,
  ADD COLUMN IF NOT EXISTS message text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS acknowledged_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.sos_incidents
  ALTER COLUMN ride_id DROP NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sos_incidents' AND column_name = 'triggered_by'
  ) THEN
    EXECUTE 'UPDATE public.sos_incidents SET reporter_id = triggered_by WHERE reporter_id IS NULL AND triggered_by IS NOT NULL';
    EXECUTE 'ALTER TABLE public.sos_incidents ALTER COLUMN triggered_by DROP NOT NULL';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sos_incidents' AND column_name = 'user_id'
  ) THEN
    EXECUTE 'UPDATE public.sos_incidents SET reporter_id = user_id WHERE reporter_id IS NULL AND user_id IS NOT NULL';
    EXECUTE 'ALTER TABLE public.sos_incidents ALTER COLUMN user_id DROP NOT NULL';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sos_incidents' AND column_name = 'notes'
  ) THEN
    EXECUTE 'UPDATE public.sos_incidents SET message = notes WHERE message IS NULL AND notes IS NOT NULL';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sos_incidents' AND column_name = 'details'
  ) THEN
    EXECUTE 'UPDATE public.sos_incidents SET message = details::text WHERE message IS NULL AND details IS NOT NULL';
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_sos_incidents_status_created
  ON public.sos_incidents (status, created_at DESC);

ALTER TABLE public.sos_incidents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sos_incidents FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.sos_incidents TO authenticated;

DROP POLICY IF EXISTS "sos_incidents_select_participant_or_admin" ON public.sos_incidents;
CREATE POLICY "sos_incidents_select_participant_or_admin"
  ON public.sos_incidents FOR SELECT TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = reporter_id
    OR EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid() OR ride_row.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "sos_incidents_insert_participant" ON public.sos_incidents;
CREATE POLICY "sos_incidents_insert_participant"
  ON public.sos_incidents FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = reporter_id
    AND EXISTS (
      SELECT 1 FROM public.users AS actor
      WHERE actor.id = auth.uid()
        AND actor.is_active = true
        AND actor.role::text IN ('passenger', 'driver')
    )
    AND (
      ride_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.rides AS ride_row
        WHERE ride_row.id = ride_id
          AND (ride_row.passenger_id = auth.uid() OR ride_row.driver_id = auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "sos_incidents_update_admin" ON public.sos_incidents;
CREATE POLICY "sos_incidents_update_admin"
  ON public.sos_incidents FOR UPDATE TO authenticated
  USING (public.is_driver_verification_admin())
  WITH CHECK (public.is_driver_verification_admin());

DROP POLICY IF EXISTS "sos_incidents_restrict_participant_or_admin" ON public.sos_incidents;
CREATE POLICY "sos_incidents_restrict_participant_or_admin"
  ON public.sos_incidents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = reporter_id
    OR EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid() OR ride_row.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "sos_incidents_restrict_insert_participant" ON public.sos_incidents;
CREATE POLICY "sos_incidents_restrict_insert_participant"
  ON public.sos_incidents AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = reporter_id
    AND EXISTS (
      SELECT 1 FROM public.users AS actor
      WHERE actor.id = auth.uid()
        AND actor.is_active = true
        AND actor.role::text IN ('passenger', 'driver')
    )
    AND (
      ride_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.rides AS ride_row
        WHERE ride_row.id = ride_id
          AND (ride_row.passenger_id = auth.uid() OR ride_row.driver_id = auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "sos_incidents_restrict_update_admin" ON public.sos_incidents;
CREATE POLICY "sos_incidents_restrict_update_admin"
  ON public.sos_incidents AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.is_driver_verification_admin())
  WITH CHECK (public.is_driver_verification_admin());

CREATE TABLE IF NOT EXISTS public.safety_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  alert_type text NOT NULL,
  severity text NOT NULL DEFAULT 'warning',
  title text NOT NULL,
  message text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  acknowledged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Repair legacy safety_alerts schemas without losing existing rows
ALTER TABLE public.safety_alerts
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT 'Safety Alert',
  ADD COLUMN IF NOT EXISTS message text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.safety_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.safety_alerts FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.safety_alerts TO authenticated;

DROP POLICY IF EXISTS "safety_alerts_select_participant_or_admin" ON public.safety_alerts;
CREATE POLICY "safety_alerts_select_participant_or_admin"
  ON public.safety_alerts FOR SELECT TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid() OR ride_row.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "safety_alerts_insert_participant" ON public.safety_alerts;
CREATE POLICY "safety_alerts_insert_participant"
  ON public.safety_alerts FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid() OR ride_row.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "safety_alerts_update_admin" ON public.safety_alerts;
CREATE POLICY "safety_alerts_update_admin"
  ON public.safety_alerts FOR UPDATE TO authenticated
  USING (public.is_driver_verification_admin())
  WITH CHECK (public.is_driver_verification_admin());

CREATE OR REPLACE FUNCTION public.deliver_sos_incident()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_reporter public.users%ROWTYPE;
  v_reporter_name text;
  v_reporter_role text;
  v_title text := 'Urgent SOS Emergency';
  v_message text;
  v_metadata jsonb;
BEGIN
  SELECT * INTO v_reporter
  FROM public.users
  WHERE id = NEW.reporter_id;

  IF NOT FOUND OR v_reporter.is_active IS DISTINCT FROM true
     OR v_reporter.role::text NOT IN ('passenger', 'driver') THEN
    RAISE EXCEPTION 'An active passenger or driver profile is required for SOS.';
  END IF;

  v_reporter_name := COALESCE(NULLIF(btrim(v_reporter.full_name), ''), 'TrustGO user');
  v_reporter_role := v_reporter.role::text;

  v_message := COALESCE(
    NULLIF(btrim(NEW.message), ''),
    'SOS triggered by ' || v_reporter_name || '.'
  );
  v_metadata := jsonb_build_object(
    'incident_id', NEW.id,
    'ride_id', NEW.ride_id,
    'reporter_id', NEW.reporter_id,
    'reporter_name', v_reporter_name,
    'reporter_role', v_reporter_role,
    'latitude', NEW.latitude,
    'longitude', NEW.longitude
  );

  IF NEW.ride_id IS NOT NULL THEN
    INSERT INTO public.safety_alerts (
      ride_id, user_id, alert_type, severity, title, message, metadata, created_at
    ) VALUES (
      NEW.ride_id,
      NEW.reporter_id,
      'sos',
      'critical',
      v_title,
      v_message,
      v_metadata,
      now()
    );
  END IF;

  INSERT INTO public.user_notifications (
    user_id, ride_id, type, title, message, link, metadata
  )
  SELECT admin.id,
         NEW.ride_id,
         'sos_admin_emergency',
         v_title,
         v_reporter_name || ' (' || v_reporter_role || ') triggered an SOS.',
         '/admin/safety',
         v_metadata
  FROM public.users AS admin
  WHERE admin.role::text = 'admin' AND admin.is_active = true
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.deliver_sos_incident() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_deliver_sos_incident ON public.sos_incidents;
CREATE TRIGGER trg_deliver_sos_incident
  AFTER INSERT ON public.sos_incidents
  FOR EACH ROW EXECUTE FUNCTION public.deliver_sos_incident();

-- ----------------------------------------------------------------------------
-- 5. DRIVER & PASSENGER DETAILS RPCs (SANITIZED, STRICT VEHICLE JOIN)
-- ----------------------------------------------------------------------------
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
SET search_path = pg_catalog, public, auth
AS $$
  SELECT
    u.id,
    COALESCE(NULLIF(btrim(u.full_name), ''), 'Assigned driver'),
    CASE
      WHEN u.phone IS NULL OR btrim(u.phone) = '' OR u.phone LIKE '%@%' THEN NULL
      ELSE btrim(u.phone)
    END,
    u.gender,
    v.vehicle_type,
    v.make,
    v.model,
    v.color,
    v.registration_number
  FROM public.rides AS ride_row
  JOIN public.users AS u ON u.id = ride_row.driver_id
  LEFT JOIN public.vehicles AS v
    ON v.id = ride_row.vehicle_id AND v.driver_id = ride_row.driver_id
  WHERE ride_row.id = p_ride_id
    AND ride_row.passenger_id = auth.uid()
    AND ride_row.driver_id IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.get_ride_driver_details(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ride_driver_details(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_ride_passenger_details(p_ride_id uuid)
RETURNS TABLE (
  passenger_id uuid,
  full_name text,
  phone text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
  SELECT
    u.id,
    COALESCE(NULLIF(btrim(u.full_name), ''), 'Passenger'),
    CASE
      WHEN u.phone IS NULL OR btrim(u.phone) = '' OR u.phone LIKE '%@%' THEN NULL
      ELSE btrim(u.phone)
    END
  FROM public.rides AS ride_row
  JOIN public.users AS u ON u.id = ride_row.passenger_id
  WHERE ride_row.id = p_ride_id
    AND ride_row.driver_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.get_ride_passenger_details(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ride_passenger_details(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RIDE COMPLETION, GPS GEOFENCE, PIN CHECK, DISPUTES & ADMIN RESOLUTION
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ride_completion_requests (
  ride_id uuid PRIMARY KEY REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  passenger_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  driver_distance_meters double precision NOT NULL CHECK (driver_distance_meters >= 0),
  status text NOT NULL DEFAULT 'pending',
  requested_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  disputed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  dispute_reason text,
  disputed_at timestamptz,
  resolved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  resolution_notes text,
  resolved_at timestamptz
);

ALTER TABLE public.ride_completion_requests
  ADD COLUMN IF NOT EXISTS disputed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS dispute_reason text,
  ADD COLUMN IF NOT EXISTS disputed_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resolution_notes text,
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz;

ALTER TABLE public.ride_completion_requests
  DROP CONSTRAINT IF EXISTS ride_completion_requests_status_check;
ALTER TABLE public.ride_completion_requests
  ADD CONSTRAINT ride_completion_requests_status_check
  CHECK (status IN ('pending', 'confirmed', 'disputed', 'admin_resolved'));

ALTER TABLE public.ride_completion_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_completion_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ride_completion_requests TO authenticated;

DROP POLICY IF EXISTS ride_completion_requests_participant_read ON public.ride_completion_requests;
CREATE POLICY ride_completion_requests_participant_read
  ON public.ride_completion_requests FOR SELECT TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = driver_id
    OR auth.uid() = passenger_id
  );

CREATE OR REPLACE FUNCTION public.request_ride_completion(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_location public.ride_location_points%ROWTYPE;
  v_distance_km double precision;
  v_inserted boolean := false;
  v_request public.ride_completion_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ride
  FROM public.rides
  WHERE id = p_ride_id
  FOR UPDATE;
  IF NOT FOUND OR v_ride.driver_id IS DISTINCT FROM auth.uid()
     OR v_ride.status::text <> 'ongoing' THEN
    RAISE EXCEPTION 'Only the assigned driver can request completion for an ongoing ride.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.ride_pins AS rp
    WHERE rp.ride_id = p_ride_id AND rp.verified_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Ride start PIN verification must be completed before requesting arrival completion.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_location
  FROM public.ride_location_points
  WHERE ride_id = p_ride_id AND recorded_by = auth.uid()
  ORDER BY created_at DESC
  LIMIT 1;
  IF NOT FOUND OR v_location.created_at < now() - interval '2 minutes'
     OR v_location.latitude NOT BETWEEN -90 AND 90
     OR v_location.longitude NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'A valid driver GPS point recorded within the last two minutes is required.'
      USING ERRCODE = '22023';
  END IF;

  v_distance_km := public.haversine_distance_km(
    v_location.latitude, v_location.longitude,
    v_ride.destination_latitude, v_ride.destination_longitude
  );
  IF v_distance_km > 0.30 THEN
    RAISE EXCEPTION 'The driver is outside the 300 meter destination geofence.'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.ride_completion_requests (
    ride_id, driver_id, passenger_id, driver_distance_meters
  ) VALUES (
    p_ride_id, auth.uid(), v_ride.passenger_id, v_distance_km * 1000
  ) ON CONFLICT (ride_id) DO NOTHING
  RETURNING * INTO v_request;
  v_inserted := FOUND;

  IF NOT v_inserted THEN
    SELECT * INTO v_request
    FROM public.ride_completion_requests
    WHERE ride_id = p_ride_id;
    IF v_request.status <> 'pending'
       OR v_request.driver_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'A completion request already exists for this ride.'
        USING ERRCODE = '23505';
    END IF;
  ELSE
    INSERT INTO public.user_notifications (
      user_id, ride_id, type, title, message, link, metadata
    ) VALUES (
      v_ride.passenger_id, p_ride_id, 'ride_completion_requested',
      'Confirm your arrival',
      'Your driver has requested ride completion at the destination. Confirm only if you have arrived.',
      '/passenger',
      jsonb_build_object('ride_id', p_ride_id, 'driver_id', auth.uid())
    );
  END IF;

  RETURN jsonb_build_object(
    'ride_id', v_request.ride_id,
    'status', v_request.status,
    'requested_at', v_request.requested_at,
    'driver_distance_meters', v_request.driver_distance_meters
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_ride_completion(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_ride_completion(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_ride_completion(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_request public.ride_completion_requests%ROWTYPE;
  v_ride public.rides%ROWTYPE;
  v_previous_sub text;
  v_previous_claims text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request
  FROM public.ride_completion_requests
  WHERE ride_id = p_ride_id
  FOR UPDATE;
  IF NOT FOUND OR v_request.passenger_id IS DISTINCT FROM auth.uid()
     OR v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'No pending completion request is available for this passenger.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ride
  FROM public.rides
  WHERE id = p_ride_id
  FOR UPDATE;
  IF NOT FOUND OR v_ride.driver_id IS DISTINCT FROM v_request.driver_id
     OR v_ride.passenger_id IS DISTINCT FROM auth.uid()
     OR v_ride.status::text <> 'ongoing' THEN
    RAISE EXCEPTION 'The ride is no longer eligible for completion.'
      USING ERRCODE = '40001';
  END IF;

  UPDATE public.ride_completion_requests
  SET status = 'confirmed', confirmed_at = now()
  WHERE ride_id = p_ride_id;

  v_previous_sub := current_setting('request.jwt.claim.sub', true);
  v_previous_claims := current_setting('request.jwt.claims', true);
  PERFORM set_config('request.jwt.claim.sub', v_request.driver_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_request.driver_id, 'role', 'authenticated')::text,
    true
  );

  UPDATE public.rides
  SET status = 'completed'
  WHERE id = p_ride_id AND status::text = 'ongoing';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ride completion did not update the ongoing ride.'
      USING ERRCODE = '40001';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', COALESCE(v_previous_sub, ''), true);
  PERFORM set_config('request.jwt.claims', COALESCE(v_previous_claims, ''), true);

  INSERT INTO public.user_notifications (
    user_id, ride_id, type, title, message, link, metadata
  ) VALUES (
    v_request.driver_id, p_ride_id, 'ride_completed', 'Ride completed',
    'The passenger confirmed arrival and the ride is complete.', '/driver',
    jsonb_build_object('ride_id', p_ride_id)
  );

  RETURN jsonb_build_object('ride_id', p_ride_id, 'status', 'completed');
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_ride_completion(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_ride_completion(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.dispute_ride_completion(
  p_ride_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_request public.ride_completion_requests%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request
  FROM public.ride_completion_requests
  WHERE ride_id = p_ride_id
  FOR UPDATE;

  IF NOT FOUND
     OR (v_request.driver_id IS DISTINCT FROM auth.uid() AND v_request.passenger_id IS DISTINCT FROM auth.uid())
     OR v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'No pending completion request is available to dispute.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.ride_completion_requests
  SET status = 'disputed',
      disputed_by = auth.uid(),
      dispute_reason = COALESCE(v_reason, 'Participant requested administrator review.'),
      disputed_at = now()
  WHERE ride_id = p_ride_id
  RETURNING * INTO v_request;

  INSERT INTO public.user_notifications (
    user_id, ride_id, type, title, message, link, metadata
  )
  SELECT admin.id,
         p_ride_id,
         'ride_completion_disputed',
         'Ride Completion Dispute',
         'A ride completion request requires administrator review.',
         '/admin/rides',
         jsonb_build_object('ride_id', p_ride_id, 'disputed_by', auth.uid(), 'reason', v_request.dispute_reason)
  FROM public.users AS admin
  WHERE admin.role::text = 'admin' AND admin.is_active = true;

  RETURN jsonb_build_object(
    'ride_id', v_request.ride_id,
    'status', v_request.status,
    'disputed_at', v_request.disputed_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.dispute_ride_completion(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispute_ride_completion(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_resolve_ride_completion(
  p_ride_id uuid,
  p_decision text,
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_request public.ride_completion_requests%ROWTYPE;
  v_ride public.rides%ROWTYPE;
  v_previous_sub text;
  v_previous_claims text;
  v_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
BEGIN
  IF NOT public.is_driver_verification_admin() THEN
    RAISE EXCEPTION 'Administrator access is required.' USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('complete', 'reject') THEN
    RAISE EXCEPTION 'Decision must be complete or reject.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_request
  FROM public.ride_completion_requests
  WHERE ride_id = p_ride_id
  FOR UPDATE;

  IF NOT FOUND OR v_request.status NOT IN ('pending', 'disputed') THEN
    RAISE EXCEPTION 'No unresolved completion request exists for this ride.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ride
  FROM public.rides
  WHERE id = p_ride_id
  FOR UPDATE;
  IF NOT FOUND OR v_ride.status::text <> 'ongoing' THEN
    RAISE EXCEPTION 'Only ongoing rides can be resolved.' USING ERRCODE = '40001';
  END IF;

  IF p_decision = 'complete' THEN
    UPDATE public.ride_completion_requests
    SET status = 'admin_resolved',
        resolved_by = auth.uid(),
        resolution_notes = v_notes,
        resolved_at = now()
    WHERE ride_id = p_ride_id;

    v_previous_sub := current_setting('request.jwt.claim.sub', true);
    v_previous_claims := current_setting('request.jwt.claims', true);
    PERFORM set_config('request.jwt.claim.sub', v_request.driver_id::text, true);
    PERFORM set_config(
      'request.jwt.claims',
      jsonb_build_object('sub', v_request.driver_id, 'role', 'authenticated')::text,
      true
    );

    UPDATE public.rides
    SET status = 'completed'
    WHERE id = p_ride_id AND status::text = 'ongoing';

    PERFORM set_config('request.jwt.claim.sub', COALESCE(v_previous_sub, ''), true);
    PERFORM set_config('request.jwt.claims', COALESCE(v_previous_claims, ''), true);

    INSERT INTO public.user_notifications (user_id, ride_id, type, title, message, link, metadata)
    VALUES
      (v_request.driver_id, p_ride_id, 'ride_completed', 'Ride completed by admin',
       'An administrator resolved the completion request and marked the ride completed.', '/driver',
       jsonb_build_object('ride_id', p_ride_id)),
      (v_request.passenger_id, p_ride_id, 'ride_completed', 'Ride completed by admin',
       'An administrator resolved the completion request and marked the ride completed.', '/passenger',
       jsonb_build_object('ride_id', p_ride_id));
  ELSE
    DELETE FROM public.ride_completion_requests WHERE ride_id = p_ride_id;
  END IF;

  INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, details)
  VALUES (
    auth.uid(),
    'ride_completion_' || p_decision,
    'ride',
    p_ride_id,
    jsonb_build_object('decision', p_decision, 'notes', v_notes)
  );

  RETURN jsonb_build_object('ride_id', p_ride_id, 'decision', p_decision);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_resolve_ride_completion(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_resolve_ride_completion(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.require_confirmed_ride_completion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.status::text = 'ongoing' AND NEW.status::text = 'completed'
     AND NOT EXISTS (
       SELECT 1 FROM public.ride_completion_requests AS request_row
       WHERE request_row.ride_id = OLD.id
         AND request_row.driver_id = OLD.driver_id
         AND request_row.passenger_id = OLD.passenger_id
         AND (
           request_row.status = 'confirmed'
           OR (request_row.status = 'admin_resolved' AND request_row.resolved_at IS NOT NULL)
         )
     ) THEN
    RAISE EXCEPTION 'Passenger confirmation is required before ride completion.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.require_confirmed_ride_completion() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_require_confirmed_ride_completion ON public.rides;
CREATE TRIGGER trg_require_confirmed_ride_completion
  BEFORE UPDATE OF status ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.require_confirmed_ride_completion();

-- ----------------------------------------------------------------------------
-- 7. TWO-WAY FARE NEGOTIATION & ATOMIC FARE LOCKING
-- ----------------------------------------------------------------------------
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS agreed_fare numeric(10, 2) CHECK (agreed_fare > 0),
  ADD COLUMN IF NOT EXISTS fare_locked_at timestamptz;

CREATE TABLE IF NOT EXISTS public.ride_fare_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  proposer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  proposer_role text NOT NULL CHECK (proposer_role IN ('passenger', 'driver')),
  amount numeric(10, 2) NOT NULL CHECK (amount > 0 AND amount <= 1000000),
  currency text NOT NULL DEFAULT 'PKR',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'rejected', 'superseded', 'expired')),
  notes text,
  responded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  responded_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ride_fare_offers_ride_created
  ON public.ride_fare_offers (ride_id, created_at DESC);

ALTER TABLE public.ride_fare_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_fare_offers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ride_fare_offers TO authenticated;

DROP POLICY IF EXISTS ride_fare_offers_select_authorized ON public.ride_fare_offers;
CREATE POLICY ride_fare_offers_select_authorized
  ON public.ride_fare_offers FOR SELECT TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR EXISTS (
      SELECT 1 FROM public.rides AS r
      WHERE r.id = ride_id
        AND (
          r.passenger_id = auth.uid()
          OR r.driver_id = auth.uid()
          OR (
            r.status::text = 'pending'
            AND r.driver_id IS NULL
            AND EXISTS (
              SELECT 1 FROM public.users AS u
              WHERE u.id = auth.uid()
                AND u.role::text = 'driver'
                AND u.is_active = true
            )
          )
        )
    )
  );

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
  v_fare_lock_bypass boolean :=
    current_setting('app.fare_negotiation_update', true) = 'on';
BEGIN
  NEW.updated_at := now();

  IF v_auth_uid IS NULL OR v_fare_lock_bypass THEN
    RETURN NEW;
  END IF;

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
     OR NEW.final_fare IS DISTINCT FROM OLD.final_fare
     OR NEW.agreed_fare IS DISTINCT FROM OLD.agreed_fare
     OR NEW.fare_locked_at IS DISTINCT FROM OLD.fare_locked_at THEN
    RAISE EXCEPTION 'Booking route, category, and fare fields cannot be modified after creation.';
  END IF;

  SELECT u.role, u.is_active, u.gender
  INTO v_user_role, v_user_active, v_user_gender
  FROM public.users u
  WHERE u.id = v_auth_uid;

  IF v_auth_uid = OLD.passenger_id AND OLD.driver_id IS DISTINCT FROM v_auth_uid THEN
    IF NEW.driver_id IS DISTINCT FROM OLD.driver_id
       OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id
       OR NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
      RAISE EXCEPTION 'Passengers cannot modify driver assignment or payment status.';
    END IF;

    IF NEW.share_token IS DISTINCT FROM OLD.share_token
       AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id
       AND NEW.vehicle_id IS NOT DISTINCT FROM OLD.vehicle_id
       AND NEW.payment_status IS NOT DISTINCT FROM OLD.payment_status
       AND NEW.accepted_at IS NOT DISTINCT FROM OLD.accepted_at
       AND NEW.started_at IS NOT DISTINCT FROM OLD.started_at
       AND NEW.completed_at IS NOT DISTINCT FROM OLD.completed_at
       AND NEW.cancelled_at IS NOT DISTINCT FROM OLD.cancelled_at THEN
      RETURN NEW;
    END IF;

    IF OLD.status IN ('pending', 'accepted') AND NEW.status = 'cancelled' THEN
      NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Passengers can only cancel pending or accepted rides.';
  END IF;

  IF v_user_role IS DISTINCT FROM 'driver' OR v_user_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Only active drivers can accept or update ride statuses.';
  END IF;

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

CREATE OR REPLACE FUNCTION public.propose_ride_fare_offer(
  p_ride_id uuid,
  p_amount numeric,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_ride public.rides%ROWTYPE;
  v_offer public.ride_fare_offers%ROWTYPE;
  v_category text;
  v_notify_user_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = auth.uid() AND is_active = true;
  IF NOT FOUND OR v_actor.role::text NOT IN ('passenger', 'driver') THEN
    RAISE EXCEPTION 'An active passenger or driver account is required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 1000000 THEN
    RAISE EXCEPTION 'Fare amount must be greater than zero.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ride
  FROM public.rides
  WHERE id = p_ride_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ride not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_ride.fare_locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'The fare for this ride is already locked.' USING ERRCODE = '40001';
  END IF;

  IF v_ride.status::text NOT IN ('pending', 'accepted') THEN
    RAISE EXCEPTION 'Fare negotiation is only allowed for pending or accepted rides.'
      USING ERRCODE = '40001';
  END IF;

  IF v_actor.role::text = 'passenger' THEN
    IF v_ride.passenger_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Only the ride passenger can propose a passenger fare.'
        USING ERRCODE = '42501';
    END IF;
    v_notify_user_id := v_ride.driver_id;
  ELSE
    IF v_ride.driver_id IS NOT NULL THEN
      IF v_ride.driver_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'Another driver is already assigned to this ride.'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      v_category := COALESCE(v_ride.ride_category::text, v_ride.ride_type::text);
      IF NOT EXISTS (
        SELECT 1
        FROM public.driver_verification_applications AS app
        JOIN public.vehicles AS v ON v.id = app.vehicle_id AND v.driver_id = auth.uid()
        WHERE app.driver_id = auth.uid()
          AND app.status = 'approved'
          AND v.is_verified = true
          AND (
            lower(btrim(v_category)) = 'women driver'
            OR lower(btrim(COALESCE(v.vehicle_type::text, ''))) = lower(btrim(v_category))
          )
      ) OR NOT public.driver_matches_ride_gender(
        v_ride.passenger_id, auth.uid(), v_category, v_ride.driver_gender_preference::text
      ) THEN
        RAISE EXCEPTION 'You are not eligible to negotiate this ride.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    v_notify_user_id := v_ride.passenger_id;
  END IF;

  UPDATE public.ride_fare_offers
  SET status = 'superseded'
  WHERE ride_id = p_ride_id
    AND proposer_id = auth.uid()
    AND status = 'pending';

  INSERT INTO public.ride_fare_offers (
    ride_id, proposer_id, proposer_role, amount, notes, expires_at
  ) VALUES (
    p_ride_id,
    auth.uid(),
    v_actor.role::text,
    round(p_amount, 2),
    NULLIF(btrim(COALESCE(p_notes, '')), ''),
    now() + interval '15 minutes'
  )
  RETURNING * INTO v_offer;

  IF v_notify_user_id IS NOT NULL THEN
    INSERT INTO public.user_notifications (
      user_id, ride_id, type, title, message, link, metadata
    ) VALUES (
      v_notify_user_id,
      p_ride_id,
      'fare_offer_proposed',
      'New Fare Offer',
      initcap(v_actor.role::text) || ' proposed PKR ' || round(p_amount, 2)::text || '.',
      CASE WHEN v_actor.role::text = 'driver' THEN '/passenger' ELSE '/driver' END,
      jsonb_build_object('ride_id', p_ride_id, 'offer_id', v_offer.id, 'amount', v_offer.amount)
    );
  END IF;

  RETURN to_jsonb(v_offer);
END;
$$;

REVOKE ALL ON FUNCTION public.propose_ride_fare_offer(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.propose_ride_fare_offer(uuid, numeric, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.respond_ride_fare_offer(
  p_offer_id uuid,
  p_decision text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_offer public.ride_fare_offers%ROWTYPE;
  v_ride public.rides%ROWTYPE;
  v_category text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('accepted', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be accepted or rejected.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = auth.uid() AND is_active = true;
  IF NOT FOUND OR v_actor.role::text NOT IN ('passenger', 'driver') THEN
    RAISE EXCEPTION 'An active passenger or driver account is required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_offer
  FROM public.ride_fare_offers
  WHERE id = p_offer_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fare offer not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_offer.status <> 'pending' THEN
    RAISE EXCEPTION 'This fare offer is no longer pending.' USING ERRCODE = '40001';
  END IF;

  IF v_offer.expires_at IS NOT NULL AND v_offer.expires_at < now() THEN
    UPDATE public.ride_fare_offers SET status = 'expired' WHERE id = p_offer_id;
    RAISE EXCEPTION 'This fare offer has expired.' USING ERRCODE = '40001';
  END IF;

  IF v_offer.proposer_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot accept or reject your own fare offer.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ride
  FROM public.rides
  WHERE id = v_offer.ride_id
  FOR UPDATE;
  IF NOT FOUND OR v_ride.status::text NOT IN ('pending', 'accepted') THEN
    RAISE EXCEPTION 'Ride is not available for fare negotiation.' USING ERRCODE = '40001';
  END IF;

  IF v_ride.fare_locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'The fare for this ride is already locked.' USING ERRCODE = '40001';
  END IF;

  IF v_offer.proposer_role = 'driver' THEN
    IF v_actor.role::text <> 'passenger' OR v_ride.passenger_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Only the ride passenger can respond to a driver counteroffer.'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF v_actor.role::text <> 'driver' THEN
      RAISE EXCEPTION 'Only an eligible driver can respond to a passenger offer.'
        USING ERRCODE = '42501';
    END IF;
    IF v_ride.driver_id IS NOT NULL AND v_ride.driver_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Another driver is already assigned to this ride.'
        USING ERRCODE = '42501';
    END IF;
    IF v_ride.driver_id IS NULL THEN
      v_category := COALESCE(v_ride.ride_category::text, v_ride.ride_type::text);
      IF NOT EXISTS (
        SELECT 1
        FROM public.driver_verification_applications AS app
        JOIN public.vehicles AS v ON v.id = app.vehicle_id AND v.driver_id = auth.uid()
        WHERE app.driver_id = auth.uid()
          AND app.status = 'approved'
          AND v.is_verified = true
          AND (
            lower(btrim(v_category)) = 'women driver'
            OR lower(btrim(COALESCE(v.vehicle_type::text, ''))) = lower(btrim(v_category))
          )
      ) OR NOT public.driver_matches_ride_gender(
        v_ride.passenger_id, auth.uid(), v_category, v_ride.driver_gender_preference::text
      ) THEN
        RAISE EXCEPTION 'You are not eligible to accept this passenger fare offer.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  UPDATE public.ride_fare_offers
  SET status = p_decision,
      responded_by = auth.uid(),
      responded_at = now()
  WHERE id = p_offer_id
  RETURNING * INTO v_offer;

  IF p_decision = 'accepted' THEN
    UPDATE public.ride_fare_offers
    SET status = 'superseded'
    WHERE ride_id = v_offer.ride_id
      AND id <> p_offer_id
      AND status = 'pending';

    PERFORM set_config('app.fare_negotiation_update', 'on', true);
    UPDATE public.rides
    SET agreed_fare = v_offer.amount,
        final_fare = v_offer.amount,
        fare_locked_at = now()
    WHERE id = v_offer.ride_id;
    PERFORM set_config('app.fare_negotiation_update', 'off', true);
  END IF;

  INSERT INTO public.user_notifications (
    user_id, ride_id, type, title, message, link, metadata
  ) VALUES (
    v_offer.proposer_id,
    v_offer.ride_id,
    'fare_offer_' || p_decision,
    CASE WHEN p_decision = 'accepted' THEN 'Fare Offer Accepted' ELSE 'Fare Offer Rejected' END,
    'Your fare offer of PKR ' || v_offer.amount::text || ' was ' || p_decision || '.',
    CASE WHEN v_offer.proposer_role = 'passenger' THEN '/passenger' ELSE '/driver' END,
    jsonb_build_object('ride_id', v_offer.ride_id, 'offer_id', v_offer.id, 'amount', v_offer.amount, 'decision', p_decision)
  );

  RETURN jsonb_build_object(
    'offer', to_jsonb(v_offer),
    'agreed_fare', CASE WHEN p_decision = 'accepted' THEN v_offer.amount ELSE v_ride.agreed_fare END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_ride_fare_offer(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_ride_fare_offer(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. REALTIME PUBLICATION MEMBERSHIP
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY ARRAY[
      'rides',
      'driver_locations',
      'user_notifications',
      'sos_incidents',
      'safety_alerts',
      'ride_completion_requests',
      'ride_fare_offers'
    ]
    LOOP
      IF to_regclass('public.' || v_table) IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = v_table
         ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END LOOP;
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 8b. DEACTIVATE LEGACY 'Women Driver' FARE CATEGORY (preserve historical rides)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.ride_fare_configs') IS NOT NULL THEN
    UPDATE public.ride_fare_configs
    SET is_active = false
    WHERE lower(btrim(ride_category)) = 'women driver'
      AND is_active = true;
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. FINAL VERIFICATION
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.driver_locations') IS NULL
     OR to_regclass('public.user_notifications') IS NULL
     OR to_regclass('public.sos_incidents') IS NULL
     OR to_regclass('public.safety_alerts') IS NULL
     OR to_regclass('public.ride_completion_requests') IS NULL
     OR to_regclass('public.ride_fare_offers') IS NULL THEN
    RAISE EXCEPTION 'Verification failed: one or more required TrustGO tables are missing.';
  END IF;

  IF to_regprocedure('public.is_driver_verification_admin()') IS NULL
     OR to_regprocedure('public.deliver_sos_incident()') IS NULL
     OR to_regprocedure('public.get_ride_driver_details(uuid)') IS NULL
     OR to_regprocedure('public.get_ride_passenger_details(uuid)') IS NULL
     OR to_regprocedure('public.request_ride_completion(uuid)') IS NULL
     OR to_regprocedure('public.confirm_ride_completion(uuid)') IS NULL
     OR to_regprocedure('public.dispute_ride_completion(uuid,text)') IS NULL
     OR to_regprocedure('public.admin_resolve_ride_completion(uuid,text,text)') IS NULL
     OR to_regprocedure('public.propose_ride_fare_offer(uuid,numeric,text)') IS NULL
     OR to_regprocedure('public.respond_ride_fare_offer(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'Verification failed: one or more required TrustGO RPCs are missing.';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
