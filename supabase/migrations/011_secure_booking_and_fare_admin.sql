-- Restrict ride creation to the authenticated API's server-only database path.
-- Fare configuration changes are active-admin-only and audit-logged atomically.

ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS route_coordinates jsonb;

CREATE OR REPLACE FUNCTION public.prevent_ride_route_coordinates_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, extensions, public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND NEW.route_coordinates IS DISTINCT FROM OLD.route_coordinates THEN
    RAISE EXCEPTION 'The calculated route geometry cannot be modified after booking.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_ride_route_coordinates_update
  ON public.rides;
CREATE TRIGGER trg_prevent_ride_route_coordinates_update
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_ride_route_coordinates_update();

DROP POLICY IF EXISTS "rides_insert_passenger_own" ON public.rides;
REVOKE INSERT ON TABLE public.rides
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_ride_booking(
  p_passenger_id uuid,
  p_pickup_address text,
  p_pickup_latitude double precision,
  p_pickup_longitude double precision,
  p_destination_address text,
  p_destination_latitude double precision,
  p_destination_longitude double precision,
  p_ride_category text,
  p_driver_gender_preference text,
  p_distance_km numeric,
  p_estimated_duration_minutes integer,
  p_route_coordinates jsonb,
  p_payment_method text
)
RETURNS public.rides
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
DECLARE
  v_passenger public.users%ROWTYPE;
  v_fare public.ride_fare_configs%ROWTYPE;
  v_route_point jsonb;
  v_booking public.rides%ROWTYPE;
  v_preference text := lower(btrim(COALESCE(p_driver_gender_preference, '')));
  v_category text := btrim(COALESCE(p_ride_category, ''));
  v_straight_distance double precision;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Ride bookings must use the authorized server booking operation.'
      USING ERRCODE = '42501';
  END IF;

  IF p_passenger_id IS NULL
     OR length(btrim(COALESCE(p_pickup_address, ''))) NOT BETWEEN 1 AND 240
     OR length(btrim(COALESCE(p_destination_address, ''))) NOT BETWEEN 1 AND 240
     OR p_pickup_latitude IS NULL OR p_pickup_longitude IS NULL
     OR p_destination_latitude IS NULL OR p_destination_longitude IS NULL
     OR p_pickup_latitude NOT BETWEEN -90 AND 90
     OR p_destination_latitude NOT BETWEEN -90 AND 90
     OR p_pickup_longitude NOT BETWEEN -180 AND 180
     OR p_destination_longitude NOT BETWEEN -180 AND 180
     OR p_distance_km IS NULL OR p_distance_km <= 0 OR p_distance_km > 1000
     OR p_estimated_duration_minutes IS NULL
     OR p_estimated_duration_minutes NOT BETWEEN 1 AND 1440
     OR lower(btrim(COALESCE(p_payment_method, ''))) NOT IN ('cash', 'card', 'wallet')
     OR jsonb_typeof(p_route_coordinates) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The ride booking details are invalid.'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_route_coordinates) NOT BETWEEN 2 AND 10000 THEN
    RAISE EXCEPTION 'The calculated route geometry is invalid.'
      USING ERRCODE = '22023';
  END IF;

  FOR v_route_point IN
    SELECT value FROM jsonb_array_elements(p_route_coordinates)
  LOOP
    IF jsonb_typeof(v_route_point) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'The calculated route geometry is invalid.'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_array_length(v_route_point) < 2
       OR jsonb_typeof(v_route_point -> 0) IS DISTINCT FROM 'number'
       OR jsonb_typeof(v_route_point -> 1) IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'The calculated route geometry is invalid.'
        USING ERRCODE = '22023';
    END IF;

    BEGIN
      IF (v_route_point ->> 0)::double precision NOT BETWEEN -180 AND 180
         OR (v_route_point ->> 1)::double precision NOT BETWEEN -90 AND 90 THEN
        RAISE EXCEPTION 'The calculated route geometry is invalid.'
          USING ERRCODE = '22023';
      END IF;
    EXCEPTION
      WHEN invalid_text_representation OR numeric_value_out_of_range THEN
        RAISE EXCEPTION 'The calculated route geometry is invalid.'
          USING ERRCODE = '22023';
    END;
  END LOOP;

  SELECT * INTO v_passenger
  FROM public.users
  WHERE id = p_passenger_id
    AND role::text = 'passenger'
    AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An active passenger profile is required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_fare
  FROM public.ride_fare_configs
  WHERE ride_category = v_category
    AND is_active = true
    AND pricing_mode = 'dynamic';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The requested ride category is unavailable.'
      USING ERRCODE = '22023';
  END IF;

  IF v_category = 'Women Driver' THEN
    IF lower(btrim(COALESCE(v_passenger.gender::text, ''))) <> 'female'
       OR v_preference <> 'female' THEN
      RAISE EXCEPTION 'Women Driver rides require a female passenger and female driver preference.'
        USING ERRCODE = '42501';
    END IF;
    v_preference := 'female';
  ELSIF lower(btrim(COALESCE(v_passenger.gender::text, ''))) <> 'female' THEN
    IF v_preference <> 'male' THEN
      RAISE EXCEPTION 'This passenger can only request male drivers.'
        USING ERRCODE = '42501';
    END IF;
    v_preference := 'male';
  ELSIF v_preference NOT IN ('female', 'male', 'either') THEN
    RAISE EXCEPTION 'The driver gender preference is invalid.'
      USING ERRCODE = '22023';
  END IF;

  v_straight_distance := public.haversine_distance_km(
    p_pickup_latitude,
    p_pickup_longitude,
    p_destination_latitude,
    p_destination_longitude
  );
  IF v_straight_distance < 0.05
     OR p_distance_km < v_straight_distance * 0.85 THEN
    RAISE EXCEPTION 'The road route is inconsistent with the selected coordinates.'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.rides (
    passenger_id,
    pickup_address,
    pickup_latitude,
    pickup_longitude,
    destination_address,
    destination_latitude,
    destination_longitude,
    ride_category,
    ride_type,
    driver_gender_preference,
    distance_km,
    estimated_duration_minutes,
    route_coordinates,
    payment_method,
    payment_status,
    status,
    requested_at
  )
  VALUES (
    p_passenger_id,
    btrim(p_pickup_address),
    p_pickup_latitude,
    p_pickup_longitude,
    btrim(p_destination_address),
    p_destination_latitude,
    p_destination_longitude,
    v_fare.ride_category,
    (
      jsonb_populate_record(
        NULL::public.rides,
        jsonb_build_object('ride_type', v_fare.ride_type)
      )
    ).ride_type,
    v_preference,
    round(p_distance_km, 2),
    p_estimated_duration_minutes,
    p_route_coordinates,
    lower(btrim(p_payment_method)),
    'pending',
    'pending',
    now()
  )
  RETURNING * INTO v_booking;

  RETURN v_booking;
END;
$$;

REVOKE ALL ON FUNCTION public.create_ride_booking(
  uuid, text, double precision, double precision, text, double precision,
  double precision, text, text, numeric, integer, jsonb, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_ride_booking(
  uuid, text, double precision, double precision, text, double precision,
  double precision, text, text, numeric, integer, jsonb, text
) TO service_role;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.ride_fare_configs
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ride_fare_configs TO authenticated;

DROP POLICY IF EXISTS "ride_fare_configs_select_admin_all"
  ON public.ride_fare_configs;
CREATE POLICY "ride_fare_configs_select_admin_all"
  ON public.ride_fare_configs FOR SELECT
  TO authenticated
  USING (public.is_driver_verification_admin());

CREATE OR REPLACE FUNCTION public.admin_update_ride_fare_config(
  p_ride_category text,
  p_base_fare numeric,
  p_rate_per_km numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_before public.ride_fare_configs%ROWTYPE;
  v_after public.ride_fare_configs%ROWTYPE;
BEGIN
  IF NOT public.is_driver_verification_admin() THEN
    RAISE EXCEPTION 'Active administrator access is required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_ride_category NOT IN ('Standard', 'Women Driver', 'Premium', 'SUV')
     OR p_base_fare IS NULL OR p_base_fare NOT BETWEEN 0 AND 100000
     OR p_rate_per_km IS NULL OR p_rate_per_km NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'The fare configuration is invalid.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_before
  FROM public.ride_fare_configs
  WHERE ride_category = p_ride_category
    AND is_active = true
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The active fare configuration was not found.'
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.ride_fare_configs
  SET base_fare = p_base_fare,
      rate_per_km = p_rate_per_km,
      updated_at = now()
  WHERE ride_category = p_ride_category
  RETURNING * INTO v_after;

  INSERT INTO public.admin_audit_logs (
    admin_id,
    action,
    target_type,
    target_id,
    details
  )
  VALUES (
    v_admin_id,
    'update_ride_fare_config',
    'ride_fare_config',
    p_ride_category,
    jsonb_build_object(
      'before', jsonb_build_object(
        'baseFare', v_before.base_fare,
        'ratePerKm', v_before.rate_per_km
      ),
      'after', jsonb_build_object(
        'baseFare', v_after.base_fare,
        'ratePerKm', v_after.rate_per_km
      )
    )
  );

  RETURN jsonb_build_object(
    'ride_category', v_after.ride_category,
    'base_fare', v_after.base_fare,
    'rate_per_km', v_after.rate_per_km,
    'updated_at', v_after.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_ride_fare_config(text, numeric, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_ride_fare_config(text, numeric, numeric)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
