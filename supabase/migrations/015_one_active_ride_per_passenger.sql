-- Prevent duplicate active passenger bookings, including concurrent requests.
-- Abort with a clear message if existing records need manual cleanup first.
DO $$
BEGIN
  IF EXISTS (
    SELECT passenger_id
    FROM public.rides
    WHERE status::text IN ('pending', 'accepted', 'ongoing')
    GROUP BY passenger_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot enforce one active ride per passenger while duplicate active rides exist. Review and resolve those records first.';
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_rides_one_active_per_passenger
  ON public.rides (passenger_id)
  WHERE status::text IN ('pending', 'accepted', 'ongoing');
