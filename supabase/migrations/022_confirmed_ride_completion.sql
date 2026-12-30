-- Passenger-confirmed destination arrival.
-- Requires 021 (which creates the dedicated user_notifications inbox).
-- Existing rides and safety records are preserved.

-- Return driver and vehicle details for the ride's canonical assignment.
-- Never substitute another vehicle owned by the same driver when vehicle_id
-- is present but cannot be joined.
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
  SELECT u.id, u.full_name, u.phone, u.gender,
         v.vehicle_type, v.make, v.model, v.color, v.registration_number
  FROM public.rides AS ride_row
  JOIN public.users AS u ON u.id = ride_row.driver_id
  LEFT JOIN public.vehicles AS v
    ON v.id = ride_row.vehicle_id AND v.driver_id = ride_row.driver_id
  WHERE ride_row.id = p_ride_id
    AND ride_row.passenger_id = auth.uid()
    AND ride_row.driver_id IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.get_ride_driver_details(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ride_driver_details(uuid)
  TO authenticated;

CREATE TABLE IF NOT EXISTS public.ride_completion_requests (
  ride_id uuid PRIMARY KEY REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  passenger_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  driver_distance_meters double precision NOT NULL
    CHECK (driver_distance_meters >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz
);

ALTER TABLE public.ride_completion_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_completion_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ride_completion_requests TO authenticated;
DROP POLICY IF EXISTS ride_completion_requests_participant_read
  ON public.ride_completion_requests;
CREATE POLICY ride_completion_requests_participant_read
  ON public.ride_completion_requests FOR SELECT TO authenticated
  USING (auth.uid() = driver_id OR auth.uid() = passenger_id);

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

  -- The existing ride transition trigger permits only the assigned driver to
  -- change ongoing to completed. After authenticating the passenger and the
  -- pending request above, temporarily run that existing transition check as
  -- the recorded driver inside this definer-only transaction.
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

-- Prevent direct PostgREST updates from bypassing passenger confirmation.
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
         AND request_row.status = 'confirmed'
     ) THEN
    RAISE EXCEPTION 'Passenger confirmation is required before ride completion.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.require_confirmed_ride_completion()
  FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_require_confirmed_ride_completion ON public.rides;
CREATE TRIGGER trg_require_confirmed_ride_completion
  BEFORE UPDATE OF status ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.require_confirmed_ride_completion();

REVOKE ALL ON FUNCTION public.request_ride_completion(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_ride_completion(uuid)
  TO authenticated;
REVOKE ALL ON FUNCTION public.confirm_ride_completion(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_ride_completion(uuid)
  TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'ride_completion_requests'
     ) THEN
    ALTER PUBLICATION supabase_realtime
      ADD TABLE public.ride_completion_requests;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
