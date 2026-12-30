-- Forward repair for migration 020. Do not rerun 020: the live database has
-- business-oriented public.notifications and a legacy SOS schema.
-- Every DDL/object creation below is safe when 020 ran partially or not at all.

-- Restore missing Auth-linked profiles. Role metadata is read only from
-- server-controlled raw_app_meta_data; editable raw_user_meta_data never grants
-- driver/admin. Existing profile rows are not updated.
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
    'phone', COALESCE(auth_user.raw_user_meta_data ->> 'phone', ''),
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

-- Keep the existing profile trigger, when present, and make its function safe
-- for future Auth users. A driver/admin role requires trusted app_metadata.
CREATE OR REPLACE FUNCTION public.create_profile_for_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
BEGIN
  v_role := CASE
    WHEN NEW.raw_app_meta_data ->> 'role' IN ('admin', 'driver')
      THEN NEW.raw_app_meta_data ->> 'role'
    ELSE 'passenger'
  END;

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
      'phone', COALESCE(NEW.raw_user_meta_data ->> 'phone', ''),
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
      AND trigger_row.tgfoid =
        'public.create_profile_for_auth_user()'::regprocedure
  ) THEN
    IF EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgrelid = 'auth.users'::regclass
        AND tgname = 'on_auth_user_created_create_profile'
        AND NOT tgisinternal
    ) THEN
      RAISE EXCEPTION
        'The expected Auth profile trigger name is already used by another function.';
    END IF;

    EXECUTE 'CREATE TRIGGER on_auth_user_created_create_profile
      AFTER INSERT ON auth.users
      FOR EACH ROW EXECUTE FUNCTION public.create_profile_for_auth_user()';
  END IF;
END;
$$;

-- Dedicated user inbox. Keep business-oriented public.notifications intact.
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
GRANT INSERT (
  user_id, ride_id, type, title, message, link, metadata
) ON public.user_notifications TO authenticated;
GRANT UPDATE (is_read) ON public.user_notifications TO authenticated;

DROP POLICY IF EXISTS "user_notifications_select_own"
  ON public.user_notifications;
CREATE POLICY "user_notifications_select_own"
  ON public.user_notifications FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_notifications_insert_related"
  ON public.user_notifications;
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
            AND (ride_row.passenger_id = auth.uid()
              OR ride_row.driver_id = auth.uid())
        )
      ))
      OR EXISTS (
        SELECT 1 FROM public.rides AS ride_row
        WHERE ride_row.id = ride_id
          AND (ride_row.passenger_id = auth.uid()
            OR ride_row.driver_id = auth.uid())
          AND user_id IN (ride_row.passenger_id, ride_row.driver_id)
      )
    )
  );

DROP POLICY IF EXISTS "user_notifications_update_own"
  ON public.user_notifications;
CREATE POLICY "user_notifications_update_own"
  ON public.user_notifications FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Ensure legacy sos_incidents schemas carry reporter_id and message columns
-- expected by the policies, trigger, and API routes.
ALTER TABLE public.sos_incidents
  ADD COLUMN IF NOT EXISTS reporter_id uuid NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS message text;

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
    WHERE table_schema = 'public' AND table_name = 'sos_incidents' AND column_name = 'details'
  ) THEN
    EXECUTE 'UPDATE public.sos_incidents SET message = details::text WHERE message IS NULL AND details IS NOT NULL';
  END IF;
END;
$$;

-- RLS stays participant/admin scoped. These policies use the actual legacy
-- reporter_id column rather than the incompatible triggered_by column.
ALTER TABLE public.sos_incidents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sos_incidents FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.sos_incidents TO authenticated;

DROP POLICY IF EXISTS "sos_incidents_select_participant_or_admin"
  ON public.sos_incidents;
CREATE POLICY "sos_incidents_select_participant_or_admin"
  ON public.sos_incidents FOR SELECT TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = reporter_id
    OR EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid()
          OR ride_row.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "sos_incidents_insert_participant"
  ON public.sos_incidents;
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
          AND (ride_row.passenger_id = auth.uid()
            OR ride_row.driver_id = auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "sos_incidents_update_admin" ON public.sos_incidents;
CREATE POLICY "sos_incidents_update_admin"
  ON public.sos_incidents FOR UPDATE TO authenticated
  USING (public.is_driver_verification_admin())
  WITH CHECK (public.is_driver_verification_admin());

-- Restrictive guards also constrain any legacy permissive policies that may
-- have survived from the database's pre-TrustGO schema.
DROP POLICY IF EXISTS "sos_incidents_restrict_participant_or_admin"
  ON public.sos_incidents;
CREATE POLICY "sos_incidents_restrict_participant_or_admin"
  ON public.sos_incidents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = reporter_id
    OR EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid()
          OR ride_row.driver_id = auth.uid())
    )
  );
DROP POLICY IF EXISTS "sos_incidents_restrict_insert_participant"
  ON public.sos_incidents;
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
    AND (ride_id IS NULL OR EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid()
          OR ride_row.driver_id = auth.uid())
    ))
  );
DROP POLICY IF EXISTS "sos_incidents_restrict_update_admin"
  ON public.sos_incidents;
CREATE POLICY "sos_incidents_restrict_update_admin"
  ON public.sos_incidents AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.is_driver_verification_admin())
  WITH CHECK (public.is_driver_verification_admin());

-- Ensure legacy safety_alerts schemas carry title, message, and metadata
-- expected by deliver_sos_incident() and safety API routes.
ALTER TABLE public.safety_alerts
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT 'Safety Alert',
  ADD COLUMN IF NOT EXISTS message text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.safety_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.safety_alerts FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.safety_alerts TO authenticated;

DROP POLICY IF EXISTS "safety_alerts_select_participant_or_admin"
  ON public.safety_alerts;
CREATE POLICY "safety_alerts_select_participant_or_admin"
  ON public.safety_alerts FOR SELECT TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid()
          OR ride_row.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "safety_alerts_insert_participant"
  ON public.safety_alerts;
CREATE POLICY "safety_alerts_insert_participant"
  ON public.safety_alerts FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid()
          OR ride_row.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "safety_alerts_update_admin" ON public.safety_alerts;
CREATE POLICY "safety_alerts_update_admin"
  ON public.safety_alerts FOR UPDATE TO authenticated
  USING (public.is_driver_verification_admin())
  WITH CHECK (public.is_driver_verification_admin());

DROP POLICY IF EXISTS "safety_alerts_restrict_participant_or_admin"
  ON public.safety_alerts;
CREATE POLICY "safety_alerts_restrict_participant_or_admin"
  ON public.safety_alerts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid()
          OR ride_row.driver_id = auth.uid())
    )
  );
DROP POLICY IF EXISTS "safety_alerts_restrict_insert_participant"
  ON public.safety_alerts;
CREATE POLICY "safety_alerts_restrict_insert_participant"
  ON public.safety_alerts AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.rides AS ride_row
      WHERE ride_row.id = ride_id
        AND (ride_row.passenger_id = auth.uid()
          OR ride_row.driver_id = auth.uid())
    )
  );
DROP POLICY IF EXISTS "safety_alerts_restrict_update_admin"
  ON public.safety_alerts;
CREATE POLICY "safety_alerts_restrict_update_admin"
  ON public.safety_alerts AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.is_driver_verification_admin())
  WITH CHECK (public.is_driver_verification_admin());

-- Atomic SOS delivery. One incident row drives one safety-feed item and one
-- administrator notification per active admin. Null ride_id still notifies.
CREATE OR REPLACE FUNCTION public.deliver_sos_incident()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_reporter public.users%ROWTYPE;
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

  v_message := COALESCE(
    NULLIF(btrim(NEW.message), ''),
    'SOS triggered by ' || v_reporter.full_name || '.'
  );
  v_metadata := jsonb_build_object(
    'incident_id', NEW.id,
    'ride_id', NEW.ride_id,
    'reporter_id', NEW.reporter_id,
    'reporter_name', v_reporter.full_name,
    'reporter_role', v_reporter.role,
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
         v_reporter.full_name || ' (' || v_reporter.role || ') triggered an SOS.',
         '/admin/safety',
         v_metadata
  FROM public.users AS admin
  WHERE admin.role::text = 'admin' AND admin.is_active = true
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.deliver_sos_incident()
  FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_deliver_sos_incident ON public.sos_incidents;
CREATE TRIGGER trg_deliver_sos_incident
  AFTER INSERT ON public.sos_incidents
  FOR EACH ROW EXECUTE FUNCTION public.deliver_sos_incident();

-- Persist new ride-request notifications for nearby eligible online drivers.
CREATE OR REPLACE FUNCTION public.notify_eligible_drivers_of_ride()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_category text := COALESCE(NEW.ride_category::text, NEW.ride_type::text);
BEGIN
  IF NEW.status::text <> 'pending' OR NEW.driver_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.user_notifications (
    user_id, ride_id, type, title, message, link, metadata
  )
  SELECT driver.id,
         NEW.id,
         'ride_request',
         'New Ride Request',
         'A nearby ' || v_category || ' ride request is available.',
         '/driver',
         jsonb_build_object(
           'ride_id', NEW.id,
           'pickup_latitude', NEW.pickup_latitude,
           'pickup_longitude', NEW.pickup_longitude,
           'ride_category', v_category
         )
  FROM public.users AS driver
  JOIN public.driver_locations AS location ON location.driver_id = driver.id
  WHERE driver.role::text = 'driver'
    AND driver.is_active = true
    AND location.is_online = true
    AND location.is_available = true
    AND location.updated_at >= now() - interval '15 minutes'
    AND public.haversine_distance_km(
      NEW.pickup_latitude, NEW.pickup_longitude,
      location.latitude, location.longitude
    ) <= 5
    AND NOT EXISTS (
      SELECT 1 FROM public.rides AS active_ride
      WHERE active_ride.driver_id = driver.id
        AND active_ride.status::text IN ('accepted', 'ongoing')
    )
    AND EXISTS (
      SELECT 1
      FROM public.vehicles AS vehicle
      JOIN public.driver_verification_applications AS application
        ON application.vehicle_id = vehicle.id
       AND application.driver_id = driver.id
       AND application.status = 'approved'
      WHERE vehicle.driver_id = driver.id
        AND vehicle.is_verified = true
        AND (
          lower(btrim(v_category)) = 'women driver'
          OR lower(btrim(COALESCE(vehicle.vehicle_type::text, ''))) =
             lower(btrim(v_category))
        )
    )
    AND public.driver_matches_ride_gender(
      NEW.passenger_id, driver.id, v_category,
      NEW.driver_gender_preference::text
    )
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_eligible_drivers_of_ride()
  FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_notify_eligible_drivers_of_ride ON public.rides;
CREATE TRIGGER trg_notify_eligible_drivers_of_ride
  AFTER INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.notify_eligible_drivers_of_ride();

-- Enable scoped Realtime delivery without changing business notifications.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public' AND tablename = 'user_notifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.user_notifications;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public' AND tablename = 'sos_incidents'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.sos_incidents;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public' AND tablename = 'safety_alerts'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.safety_alerts;
    END IF;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
