-- Fix live RLS policies on public.rides that still checked legacy tables
-- (driver_verifications and vehicle_verifications) instead of the tables the
-- admin approval flow writes to (driver_verification_applications and vehicles).
-- Preserves all restrictive verification and gender-matching policies.

DROP POLICY IF EXISTS "rides_select_passenger_or_driver" ON public.rides;
CREATE POLICY "rides_select_passenger_or_driver"
  ON public.rides FOR SELECT
  TO authenticated
  USING (
    auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status::text = 'pending'
      AND driver_id IS NULL
      AND public.driver_can_receive_ride_request_with_verification(
        COALESCE(ride_category::text, ride_type::text)
      )
      AND public.driver_matches_ride_gender(
        passenger_id,
        auth.uid(),
        COALESCE(ride_category::text, ride_type::text),
        driver_gender_preference
      )
    )
  );

DROP POLICY IF EXISTS "rides_update_passenger_or_driver" ON public.rides;
CREATE POLICY "rides_update_passenger_or_driver"
  ON public.rides FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status::text = 'pending'
      AND driver_id IS NULL
      AND public.driver_can_receive_ride_request_with_verification(
        COALESCE(ride_category::text, ride_type::text)
      )
      AND public.driver_matches_ride_gender(
        passenger_id,
        auth.uid(),
        COALESCE(ride_category::text, ride_type::text),
        driver_gender_preference
      )
    )
  )
  WITH CHECK (
    auth.uid() = passenger_id
    OR auth.uid() = driver_id
  );

NOTIFY pgrst, 'reload schema';
