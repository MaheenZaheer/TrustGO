-- Live Photo Identity Verification for Female Rides (Women Driver / female preference).
-- Extends existing public.ride_photo_verifications and private bucket trustgo-live-verification.
-- Preserves existing columns, rides, and historical rows.

-- 1. Ensure private bucket exists with image-only, 5 MB limits.
DO $$
DECLARE
  v_mimes text[] := ARRAY['image/jpeg', 'image/png', 'image/webp'];
BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'trustgo-live-verification') THEN
    UPDATE storage.buckets
    SET public = false,
        file_size_limit = 5242880,
        allowed_mime_types = v_mimes
    WHERE id = 'trustgo-live-verification';
  ELSE
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('trustgo-live-verification', 'trustgo-live-verification', false, 5242880, v_mimes);
  END IF;
END $$;

-- 2. Add peer decision and fraud-reporting columns to public.ride_photo_verifications.
CREATE TABLE IF NOT EXISTS public.ride_photo_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL UNIQUE REFERENCES public.rides(id) ON DELETE CASCADE,
  passenger_confirmed boolean NOT NULL DEFAULT false,
  driver_confirmed boolean NOT NULL DEFAULT false,
  passenger_photo_path text,
  driver_photo_path text,
  passenger_confirmed_at timestamptz,
  driver_confirmed_at timestamptz,
  required_for_ride boolean NOT NULL DEFAULT false,
  mismatch_blocked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ride_photo_verifications
  ADD COLUMN IF NOT EXISTS passenger_decision text,
  ADD COLUMN IF NOT EXISTS driver_decision text,
  ADD COLUMN IF NOT EXISTS mismatch_reported_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mismatch_reported_role text,
  ADD COLUMN IF NOT EXISTS mismatch_target_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mismatch_reason text,
  ADD COLUMN IF NOT EXISTS mismatch_reported_at timestamptz,
  ADD COLUMN IF NOT EXISTS admin_resolved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS admin_resolved_at timestamptz;

ALTER TABLE public.ride_photo_verifications
  DROP CONSTRAINT IF EXISTS ride_photo_verifications_passenger_decision_check;
ALTER TABLE public.ride_photo_verifications
  ADD CONSTRAINT ride_photo_verifications_passenger_decision_check
  CHECK (passenger_decision IS NULL OR passenger_decision IN ('approved', 'disapproved'));

ALTER TABLE public.ride_photo_verifications
  DROP CONSTRAINT IF EXISTS ride_photo_verifications_driver_decision_check;
ALTER TABLE public.ride_photo_verifications
  ADD CONSTRAINT ride_photo_verifications_driver_decision_check
  CHECK (driver_decision IS NULL OR driver_decision IN ('approved', 'disapproved'));

ALTER TABLE public.ride_photo_verifications
  DROP CONSTRAINT IF EXISTS ride_photo_verifications_mismatch_role_check;
ALTER TABLE public.ride_photo_verifications
  ADD CONSTRAINT ride_photo_verifications_mismatch_role_check
  CHECK (mismatch_reported_role IS NULL OR mismatch_reported_role IN ('passenger', 'driver'));

ALTER TABLE public.ride_photo_verifications
  DROP CONSTRAINT IF EXISTS ride_photo_verifications_mismatch_reason_check;
ALTER TABLE public.ride_photo_verifications
  ADD CONSTRAINT ride_photo_verifications_mismatch_reason_check
  CHECK (mismatch_reason IS NULL OR char_length(btrim(mismatch_reason)) <= 1000);

CREATE INDEX IF NOT EXISTS idx_ride_photo_verifications_mismatch
  ON public.ride_photo_verifications (mismatch_blocked, mismatch_reported_at DESC)
  WHERE mismatch_blocked = true;

-- 3. Restrict direct client writes: API routes use server-only service role after RBAC checks.
ALTER TABLE public.ride_photo_verifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_photo_verifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ride_photo_verifications TO authenticated;

DROP POLICY IF EXISTS "ride_photo_verifications_select_participant_or_admin"
  ON public.ride_photo_verifications;
CREATE POLICY "ride_photo_verifications_select_participant_or_admin"
  ON public.ride_photo_verifications FOR SELECT
  TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR EXISTS (
      SELECT 1 FROM public.rides AS r
      WHERE r.id = ride_id
        AND (r.passenger_id = auth.uid() OR r.driver_id = auth.uid())
    )
  );

-- 4. Keep existing live rule: require live photo verification whenever either
--    the passenger or the driver is female (or the ride is Women Driver / female pref).
CREATE OR REPLACE FUNCTION public.phase1_create_live_photo_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_passenger_gender text;
  v_driver_gender text;
  v_category text;
  v_pref text;
  v_required boolean;
BEGIN
  IF NEW.status::text IS DISTINCT FROM 'accepted'
     OR OLD.status::text IS DISTINCT FROM 'pending' THEN
    RETURN NEW;
  END IF;

  SELECT lower(btrim(COALESCE(gender::text, '')))
  INTO v_passenger_gender
  FROM public.users
  WHERE id = NEW.passenger_id;

  SELECT lower(btrim(COALESCE(gender::text, '')))
  INTO v_driver_gender
  FROM public.users
  WHERE id = NEW.driver_id;

  v_category := lower(btrim(COALESCE(NEW.ride_category::text, NEW.ride_type::text, '')));
  v_pref := lower(btrim(COALESCE(NEW.driver_gender_preference, '')));
  v_required := (
    v_passenger_gender = 'female'
    OR v_driver_gender = 'female'
    OR v_category = 'women driver'
    OR v_pref = 'female'
  );

  INSERT INTO public.ride_photo_verifications (
    ride_id,
    required_for_ride
  )
  VALUES (NEW.id, v_required)
  ON CONFLICT (ride_id) DO UPDATE
  SET required_for_ride = EXCLUDED.required_for_ride,
      updated_at = now();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_phase1_create_live_photo_verification ON public.rides;
CREATE TRIGGER trg_phase1_create_live_photo_verification
  AFTER UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.phase1_create_live_photo_verification();

-- 5. Enforce live photo approval before starting a female ride (accepted -> ongoing).
CREATE OR REPLACE FUNCTION public.phase1_require_live_photo_before_start()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_verification public.ride_photo_verifications%ROWTYPE;
BEGIN
  IF OLD.status::text = 'accepted'
     AND NEW.status::text = 'ongoing' THEN
    SELECT *
    INTO v_verification
    FROM public.ride_photo_verifications
    WHERE ride_id = NEW.id;

    IF FOUND
       AND v_verification.required_for_ride
       AND (
         v_verification.passenger_photo_path IS NULL
         OR v_verification.driver_photo_path IS NULL
         OR v_verification.passenger_confirmed IS DISTINCT FROM true
         OR v_verification.driver_confirmed IS DISTINCT FROM true
         OR v_verification.mismatch_blocked IS DISTINCT FROM false
       ) THEN
      RAISE EXCEPTION
        'Both participants must upload a live photo and approve each other before ride start.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_phase1_require_live_photo_before_start ON public.rides;
CREATE TRIGGER trg_phase1_require_live_photo_before_start
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.phase1_require_live_photo_before_start();

-- 6. Keep fare recalculation on INSERT only so admin fare edits never lock existing rides.
DO $$
BEGIN
  IF to_regprocedure('public.phase1_recalculate_ride_fare()') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_phase1_recalculate_ride_fare ON public.rides;
    CREATE TRIGGER trg_phase1_recalculate_ride_fare
      BEFORE INSERT ON public.rides
      FOR EACH ROW
      EXECUTE FUNCTION public.phase1_recalculate_ride_fare();
  END IF;
END $$;

-- 7. Enable Realtime on ride_photo_verifications so both parties see uploads & decisions live.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'ride_photo_verifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.ride_photo_verifications;
    END IF;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
