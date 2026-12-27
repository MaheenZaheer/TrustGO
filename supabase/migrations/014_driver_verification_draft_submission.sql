-- Keep document collection separate from formal administrator review.
-- Existing pending/approved/rejected applications retain their current state.

ALTER TABLE public.driver_verification_applications
  ALTER COLUMN status SET DEFAULT 'draft';

ALTER TABLE public.driver_verification_applications
  DROP CONSTRAINT IF EXISTS driver_verification_applications_status_check;
ALTER TABLE public.driver_verification_applications
  ADD CONSTRAINT driver_verification_applications_status_check
  CHECK (status IN ('draft', 'pending', 'approved', 'rejected'));

ALTER TABLE public.driver_verification_applications
  DROP CONSTRAINT IF EXISTS driver_verification_application_decision_check;
ALTER TABLE public.driver_verification_applications
  ADD CONSTRAINT driver_verification_application_decision_check CHECK (
    (status IN ('draft', 'pending')
      AND reviewed_at IS NULL
      AND reviewed_by IS NULL
      AND rejection_reason IS NULL)
    OR
    (status = 'approved'
      AND reviewed_at IS NOT NULL
      AND reviewed_by IS NOT NULL
      AND rejection_reason IS NULL)
    OR
    (status = 'rejected'
      AND reviewed_at IS NOT NULL
      AND reviewed_by IS NOT NULL
      AND char_length(btrim(COALESCE(rejection_reason, ''))) BETWEEN 1 AND 1000)
  );

DROP INDEX IF EXISTS public.idx_driver_verification_one_pending;
CREATE UNIQUE INDEX IF NOT EXISTS idx_driver_verification_one_active_application
  ON public.driver_verification_applications (driver_id)
  WHERE status IN ('draft', 'pending');

CREATE OR REPLACE FUNCTION public.guard_driver_verification_application()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NULL
       OR auth.uid() IS DISTINCT FROM NEW.driver_id
       OR NEW.status <> 'draft'
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.rejection_reason IS NOT NULL
       OR NEW.submitted_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'Drivers may only create a draft verification application for themselves.';
    END IF;

    PERFORM pg_advisory_xact_lock(pg_catalog.hashtext(NEW.driver_id::text));

    IF NOT EXISTS (
      SELECT 1 FROM public.users AS driver
      WHERE driver.id = NEW.driver_id
        AND driver.role::text = 'driver'
        AND driver.is_active = true
    ) OR NOT EXISTS (
      SELECT 1 FROM public.vehicles AS vehicle
      WHERE vehicle.id = NEW.vehicle_id
        AND vehicle.driver_id = NEW.driver_id
    ) THEN
      RAISE EXCEPTION 'An active driver and their own vehicle are required to apply.';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.driver_verification_applications AS existing
      WHERE existing.driver_id = NEW.driver_id
        AND existing.status = 'approved'
    ) THEN
      RAISE EXCEPTION 'An approved driver must contact support before submitting another application.';
    END IF;

    RETURN NEW;
  END IF;

  IF OLD.status = 'draft'
     AND auth.uid() = OLD.driver_id
     AND NEW.id IS NOT DISTINCT FROM OLD.id
     AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id
     AND NEW.vehicle_id IS NOT DISTINCT FROM OLD.vehicle_id
     AND NEW.status = 'pending'
     AND NEW.submitted_at IS NOT DISTINCT FROM now()
     AND NEW.reviewed_at IS NULL
     AND NEW.reviewed_by IS NULL
     AND NEW.rejection_reason IS NULL THEN
    IF EXISTS (
      SELECT 1
      FROM unnest(ARRAY[
        'cnic_front', 'cnic_back', 'driving_license',
        'vehicle_registration', 'vehicle_photo', 'profile_photo'
      ]) AS required(document_type)
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.driver_verification_documents AS document
        WHERE document.application_id = OLD.id
          AND document.driver_id = OLD.driver_id
          AND document.document_type = required.document_type
      )
    ) THEN
      RAISE EXCEPTION 'All six required verification documents must be uploaded before submission.';
    END IF;
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL
     OR NOT public.is_driver_verification_admin()
     OR OLD.status <> 'pending'
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.driver_id IS DISTINCT FROM OLD.driver_id
     OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.status NOT IN ('approved', 'rejected')
     OR NEW.reviewed_by IS DISTINCT FROM auth.uid()
     OR NEW.reviewed_at IS NULL THEN
    RAISE EXCEPTION 'Only an active administrator may decide a submitted pending application.';
  END IF;

  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS "driver_verification_applications_insert_owner"
  ON public.driver_verification_applications;
CREATE POLICY "driver_verification_applications_insert_owner"
  ON public.driver_verification_applications FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = driver_id
    AND status = 'draft'
    AND reviewed_at IS NULL
    AND reviewed_by IS NULL
    AND rejection_reason IS NULL
    AND EXISTS (
      SELECT 1 FROM public.users AS driver
      WHERE driver.id = auth.uid()
        AND driver.role::text = 'driver'
        AND driver.is_active = true
    )
  );

CREATE OR REPLACE FUNCTION public.submit_driver_verification_application(
  p_application_id uuid
)
RETURNS public.driver_verification_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_application public.driver_verification_applications%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users AS driver
    WHERE driver.id = auth.uid()
      AND driver.role::text = 'driver'
      AND driver.is_active = true
  ) THEN
    RAISE EXCEPTION 'An active driver account is required to submit verification documents.';
  END IF;

  SELECT application.*
  INTO v_application
  FROM public.driver_verification_applications AS application
  WHERE application.id = p_application_id
    AND application.driver_id = auth.uid()
    AND application.status = 'draft'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only your own draft application can be submitted.';
  END IF;

  UPDATE public.driver_verification_applications
  SET status = 'pending', submitted_at = now()
  WHERE id = v_application.id
  RETURNING * INTO v_application;

  RETURN v_application;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_driver_verification_application(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_driver_verification_application(uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_driver_verification_document()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  expected_prefix text;
BEGIN
  IF NEW.document_type NOT IN (
       'cnic_front', 'cnic_back', 'driving_license', 'vehicle_registration',
       'vehicle_photo', 'profile_photo', 'live_selfie'
     )
     OR NEW.content_type NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
     OR NEW.size_bytes NOT BETWEEN 1 AND 10485760
     OR (
       NEW.document_type IN ('vehicle_photo', 'profile_photo', 'live_selfie')
       AND NEW.content_type NOT IN ('image/jpeg', 'image/png', 'image/webp')
     ) THEN
    RAISE EXCEPTION 'The verification document type or file metadata is invalid.';
  END IF;

  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Verification document records are immutable.';
  END IF;

  expected_prefix := format('%s/%s/%s/', NEW.driver_id, NEW.application_id, NEW.document_type);
  IF auth.uid() IS NULL
     OR auth.uid() IS DISTINCT FROM NEW.driver_id
     OR left(NEW.storage_path, length(expected_prefix)) <> expected_prefix
     OR NOT EXISTS (
       SELECT 1 FROM public.driver_verification_applications AS application
       WHERE application.id = NEW.application_id
         AND application.driver_id = NEW.driver_id
         AND application.status = 'draft'
     )
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects AS stored_object
       WHERE stored_object.bucket_id = 'trustgo-driver-verification'
         AND stored_object.name = NEW.storage_path
     ) THEN
    RAISE EXCEPTION 'A driver may only register an uploaded document for their own draft application.';
  END IF;

  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS "driver_verification_documents_insert_owner_pending"
  ON public.driver_verification_documents;
CREATE POLICY "driver_verification_documents_insert_owner_pending"
  ON public.driver_verification_documents FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = driver_id
    AND EXISTS (
      SELECT 1 FROM public.driver_verification_applications AS application
      WHERE application.id = application_id
        AND application.driver_id = auth.uid()
        AND application.status = 'draft'
    )
  );
