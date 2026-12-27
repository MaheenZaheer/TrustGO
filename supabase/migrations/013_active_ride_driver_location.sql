-- Expose the newest safety location point only to its ride's passenger.
-- Active ride points are written to the existing public.ride_location_points table.

CREATE OR REPLACE FUNCTION public.get_active_ride_driver_location(p_ride_id uuid)
RETURNS TABLE (
  latitude double precision,
  longitude double precision,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT point.latitude, point.longitude, point.created_at
  FROM public.rides AS r
  INNER JOIN LATERAL (
    SELECT location.latitude, location.longitude, location.created_at
    FROM public.ride_location_points AS location
    WHERE location.ride_id = r.id
      AND location.recorded_by = r.driver_id
    ORDER BY location.created_at DESC
    LIMIT 1
  ) AS point ON true
  WHERE auth.uid() IS NOT NULL
    AND r.id = p_ride_id
    AND r.passenger_id = auth.uid()
    AND r.status IN ('accepted', 'ongoing')
    AND point.created_at >= now() - interval '2 minutes'
    AND point.latitude BETWEEN -90 AND 90
    AND point.longitude BETWEEN -180 AND 180;
$$;

REVOKE ALL ON FUNCTION public.get_active_ride_driver_location(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_active_ride_driver_location(uuid) TO authenticated;
