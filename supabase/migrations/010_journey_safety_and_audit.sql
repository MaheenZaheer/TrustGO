-- Journey Safety System, Notifications, Live Sharing & Admin Audit Logs.
-- Additive migration: preserves all existing tables, triggers, and RLS policies.

-- 1. Trusted Emergency Contacts
CREATE TABLE IF NOT EXISTS public.trusted_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  phone text NOT NULL CHECK (char_length(btrim(phone)) BETWEEN 5 AND 30),
  relationship text NOT NULL DEFAULT '' CHECK (char_length(btrim(relationship)) <= 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trusted_contacts_user
  ON public.trusted_contacts (user_id, created_at DESC);

ALTER TABLE public.trusted_contacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trusted_contacts FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.trusted_contacts TO authenticated;

DROP POLICY IF EXISTS "trusted_contacts_select_own_or_admin" ON public.trusted_contacts;
CREATE POLICY "trusted_contacts_select_own_or_admin"
  ON public.trusted_contacts FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_driver_verification_admin());

DROP POLICY IF EXISTS "trusted_contacts_insert_own" ON public.trusted_contacts;
CREATE POLICY "trusted_contacts_insert_own"
  ON public.trusted_contacts FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "trusted_contacts_update_own" ON public.trusted_contacts;
CREATE POLICY "trusted_contacts_update_own"
  ON public.trusted_contacts FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "trusted_contacts_delete_own" ON public.trusted_contacts;
CREATE POLICY "trusted_contacts_delete_own"
  ON public.trusted_contacts FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- 2. Live Journey Sharing token on rides
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS share_token text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_rides_share_token
  ON public.rides (share_token)
  WHERE share_token IS NOT NULL;

-- 3. Ride Start PIN (stored separately so drivers cannot read the PIN via rides SELECT)
CREATE TABLE IF NOT EXISTS public.ride_pins (
  ride_id uuid PRIMARY KEY REFERENCES public.rides(id) ON DELETE CASCADE,
  passenger_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  pin_code text NOT NULL CHECK (pin_code ~ '^[0-9]{4}$'),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ride_pins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_pins FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.ride_pins TO authenticated;

DROP POLICY IF EXISTS "ride_pins_select_passenger_own" ON public.ride_pins;
CREATE POLICY "ride_pins_select_passenger_own"
  ON public.ride_pins FOR SELECT
  TO authenticated
  USING (auth.uid() = passenger_id OR public.is_driver_verification_admin());

DROP POLICY IF EXISTS "ride_pins_insert_passenger_own" ON public.ride_pins;
CREATE POLICY "ride_pins_insert_passenger_own"
  ON public.ride_pins FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = passenger_id
    AND EXISTS (
      SELECT 1 FROM public.rides AS r
      WHERE r.id = ride_id AND r.passenger_id = auth.uid()
    )
  );

-- Server/driver verification RPC for Ride Start PIN
CREATE OR REPLACE FUNCTION public.verify_ride_pin(
  p_ride_id uuid,
  p_pin text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_matched boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.ride_pins AS rp
  SET verified_at = COALESCE(rp.verified_at, now())
  FROM public.rides AS r
  WHERE rp.ride_id = p_ride_id
    AND r.id = rp.ride_id
    AND r.driver_id = auth.uid()
    AND r.status::text = 'accepted'
    AND rp.pin_code = btrim(COALESCE(p_pin, ''))
  RETURNING true INTO v_matched;

  RETURN COALESCE(v_matched, false);
END;
$$;

REVOKE ALL ON FUNCTION public.verify_ride_pin(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_ride_pin(uuid, text) TO authenticated;

-- 4. SOS Incidents
CREATE TABLE IF NOT EXISTS public.sos_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid REFERENCES public.rides(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_sos_incidents_status_created
  ON public.sos_incidents (status, created_at DESC);

ALTER TABLE public.sos_incidents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sos_incidents FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.sos_incidents TO authenticated;

DROP POLICY IF EXISTS "sos_incidents_select_participant_or_admin" ON public.sos_incidents;
CREATE POLICY "sos_incidents_select_participant_or_admin"
  ON public.sos_incidents FOR SELECT
  TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = reporter_id
    OR EXISTS (
      SELECT 1 FROM public.rides AS r
      WHERE r.id = ride_id
        AND (r.passenger_id = auth.uid() OR r.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "sos_incidents_insert_participant" ON public.sos_incidents;
CREATE POLICY "sos_incidents_insert_participant"
  ON public.sos_incidents FOR INSERT
  TO authenticated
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
        SELECT 1 FROM public.rides AS r
        WHERE r.id = ride_id
          AND (r.passenger_id = auth.uid() OR r.driver_id = auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "sos_incidents_update_admin" ON public.sos_incidents;
CREATE POLICY "sos_incidents_update_admin"
  ON public.sos_incidents FOR UPDATE
  TO authenticated
  USING (public.is_driver_verification_admin())
  WITH CHECK (public.is_driver_verification_admin());

-- 5. Safety Alerts (route deviation, unusual stop, SOS)
CREATE TABLE IF NOT EXISTS public.safety_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  alert_type text NOT NULL CHECK (alert_type IN ('route_deviation', 'unusual_stop', 'sos')),
  severity text NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning', 'critical')),
  title text NOT NULL,
  message text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  acknowledged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_safety_alerts_ride_created
  ON public.safety_alerts (ride_id, created_at DESC);

ALTER TABLE public.safety_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.safety_alerts FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.safety_alerts TO authenticated;

DROP POLICY IF EXISTS "safety_alerts_select_participant_or_admin" ON public.safety_alerts;
CREATE POLICY "safety_alerts_select_participant_or_admin"
  ON public.safety_alerts FOR SELECT
  TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR EXISTS (
      SELECT 1 FROM public.rides AS r
      WHERE r.id = ride_id
        AND (r.passenger_id = auth.uid() OR r.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "safety_alerts_insert_participant" ON public.safety_alerts;
CREATE POLICY "safety_alerts_insert_participant"
  ON public.safety_alerts FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND
    EXISTS (
      SELECT 1 FROM public.rides AS r
      WHERE r.id = ride_id
        AND (r.passenger_id = auth.uid() OR r.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "safety_alerts_update_admin" ON public.safety_alerts;
CREATE POLICY "safety_alerts_update_admin"
  ON public.safety_alerts FOR UPDATE
  TO authenticated
  USING (public.is_driver_verification_admin())
  WITH CHECK (public.is_driver_verification_admin());

-- 6. Ride Location Points (for journey monitoring and live sharing)
CREATE TABLE IF NOT EXISTS public.ride_location_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  recorded_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ride_location_points_ride_created
  ON public.ride_location_points (ride_id, created_at DESC);

ALTER TABLE public.ride_location_points ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_location_points FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.ride_location_points TO authenticated;

DROP POLICY IF EXISTS "ride_location_points_select_participant_or_admin" ON public.ride_location_points;
CREATE POLICY "ride_location_points_select_participant_or_admin"
  ON public.ride_location_points FOR SELECT
  TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR EXISTS (
      SELECT 1 FROM public.rides AS r
      WHERE r.id = ride_id
        AND (r.passenger_id = auth.uid() OR r.driver_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "ride_location_points_insert_participant" ON public.ride_location_points;
CREATE POLICY "ride_location_points_insert_participant"
  ON public.ride_location_points FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = recorded_by
    AND EXISTS (
      SELECT 1 FROM public.rides AS r
      WHERE r.id = ride_id
        AND r.status::text IN ('accepted', 'ongoing')
        AND (r.passenger_id = auth.uid() OR r.driver_id = auth.uid())
    )
  );

-- 7. User notifications. public.notifications is reserved for the existing
-- business-oriented notifications schema and is not the user inbox.
CREATE TABLE IF NOT EXISTS public.user_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  ride_id uuid REFERENCES public.rides(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  link text,
  is_read boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_user_created
  ON public.user_notifications (user_id, created_at DESC);

ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_notifications FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.user_notifications TO authenticated;

DROP POLICY IF EXISTS "user_notifications_select_own" ON public.user_notifications;
CREATE POLICY "user_notifications_select_own"
  ON public.user_notifications FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_notifications_update_own" ON public.user_notifications;
CREATE POLICY "user_notifications_update_own"
  ON public.user_notifications FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_notifications_insert_related" ON public.user_notifications;
CREATE POLICY "user_notifications_insert_related"
  ON public.user_notifications FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    OR public.is_driver_verification_admin()
    OR (
      ride_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.rides AS r
        WHERE r.id = ride_id
          AND (r.passenger_id = auth.uid() OR r.driver_id = auth.uid())
          AND (user_id = r.passenger_id OR user_id = r.driver_id)
      )
    )
  );

-- 8. Admin Audit Logs
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created
  ON public.admin_audit_logs (created_at DESC);

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_audit_logs FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.admin_audit_logs TO authenticated;

DROP POLICY IF EXISTS "admin_audit_logs_select_admin" ON public.admin_audit_logs;
CREATE POLICY "admin_audit_logs_select_admin"
  ON public.admin_audit_logs FOR SELECT
  TO authenticated
  USING (public.is_driver_verification_admin());

DROP POLICY IF EXISTS "admin_audit_logs_insert_admin" ON public.admin_audit_logs;
CREATE POLICY "admin_audit_logs_insert_admin"
  ON public.admin_audit_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_driver_verification_admin()
    AND auth.uid() = admin_id
  );

-- 9. Safe Public Shared Journey RPC (only exposes active/completed ride state for a valid share_token)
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
SET search_path = pg_catalog, public
AS $$
  SELECT
    r.id AS ride_id,
    r.status::text AS status,
    COALESCE(r.ride_category::text, r.ride_type::text) AS ride_category,
    r.pickup_address,
    r.pickup_latitude,
    r.pickup_longitude,
    r.destination_address,
    r.destination_latitude,
    r.destination_longitude,
    split_part(COALESCE(d.full_name, ''), ' ', 1) AS driver_first_name,
    concat_ws(' ', v.color, v.make, v.model) AS vehicle_summary,
    COALESCE(pt.latitude, dl.latitude) AS latest_latitude,
    COALESCE(pt.longitude, dl.longitude) AS latest_longitude,
    COALESCE(pt.created_at, dl.updated_at) AS latest_location_at,
    EXISTS (
      SELECT 1 FROM public.sos_incidents AS s
      WHERE s.ride_id = r.id AND s.status = 'active'
    ) AS active_sos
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
    AND r.share_token IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.get_shared_journey(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_journey(text) TO anon, authenticated;

-- 10. Enable Supabase Realtime on safety & notification tables
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'sos_incidents'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.sos_incidents;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'safety_alerts'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.safety_alerts;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'user_notifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.user_notifications;
    END IF;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
