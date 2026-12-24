-- Proposed private driver verification workflow.
-- This uses its own constrained text status and does not assume or alter
-- public.verification_status or any existing users verification columns.

DO $$
BEGIN
  IF to_regclass('public.users') IS NULL
     OR to_regclass('public.vehicles') IS NULL
     OR to_regclass('public.driver_locations') IS NULL
     OR to_regclass('public.rides') IS NULL
     OR to_regclass('storage.buckets') IS NULL
     OR to_regclass('storage.objects') IS NULL
     OR to_regprocedure('storage.foldername(text)') IS NULL
     OR to_regprocedure('public.is_driver_verification_admin()') IS NULL
     OR to_regprocedure('public.driver_can_receive_ride_request(text)') IS NULL
     OR to_regprocedure(
       'public.get_nearby_available_drivers_for_category(double precision,double precision,double precision,text,integer)'
     ) IS NULL
     OR to_regprocedure('public.enforce_driver_location_eligibility()') IS NULL
     OR to_regprocedure('public.validate_ride_driver_assignment()') IS NULL THEN
    RAISE EXCEPTION
      'Driver verification prerequisites or expected driver workflow functions are missing; inspect the schema and Storage configuration before applying this migration.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('users', 'id'),
        ('users', 'role'),
        ('users', 'is_active'),
        ('vehicles', 'id'),
        ('vehicles', 'driver_id'),
        ('vehicles', 'vehicle_type'),
        ('vehicles', 'is_verified'),
        ('driver_locations', 'driver_id'),
        ('driver_locations', 'is_online'),
        ('driver_locations', 'is_available'),
        ('driver_locations', 'updated_at'),
        ('rides', 'status'),
        ('rides', 'driver_id'),
        ('rides', 'vehicle_id')
    ) AS expected(table_name, column_name)
    WHERE NOT EXISTS (
      SELECT 1
      FROM information_schema.columns AS actual
      WHERE actual.table_schema = 'public'
        AND actual.table_name = expected.table_name
        AND actual.column_name = expected.column_name
    )
  ) THEN
    RAISE EXCEPTION
      'Driver verification prerequisites do not match the reviewed TrustGO schema.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('public', 'users'),
        ('public', 'vehicles'),
        ('public', 'driver_locations'),
        ('public', 'rides'),
        ('storage', 'objects')
    ) AS expected(schema_name, table_name)
    WHERE NOT EXISTS (
      SELECT 1
      FROM pg_class AS relation
      JOIN pg_namespace AS namespace
        ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = expected.schema_name
        AND relation.relname = expected.table_name
        AND relation.relrowsecurity = true
    )
  ) THEN
    RAISE EXCEPTION
      'RLS must be enabled on TrustGO and Storage tables before applying this migration.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policies AS existing_policy
    WHERE existing_policy.schemaname = 'storage'
      AND existing_policy.tablename = 'objects'
      AND existing_policy.cmd IN ('INSERT', 'ALL')
      AND existing_policy.roles && ARRAY['anon', 'authenticated', 'public']::name[]
      AND (
        existing_policy.with_check IS NULL
        OR existing_policy.with_check NOT ILIKE '%bucket_id%'
        OR existing_policy.with_check ILIKE '%trustgo-driver-verification%'
        OR existing_policy.with_check !~* 'bucket_id[[:space:]]*=[[:space:]]*''[^'']+'''
        OR existing_policy.with_check ~* '\mOR\M'
      )
  ) OR EXISTS (
    SELECT 1
    FROM pg_policies AS existing_policy
    WHERE existing_policy.schemaname = 'storage'
      AND existing_policy.tablename = 'objects'
      AND existing_policy.cmd IN ('SELECT', 'ALL')
      AND existing_policy.policyname <>
        'driver_verification_storage_select_owner_or_admin'
      AND existing_policy.roles && ARRAY['anon', 'authenticated', 'public']::name[]
      AND (
        existing_policy.qual IS NULL
        OR existing_policy.qual NOT ILIKE '%bucket_id%'
        OR existing_policy.qual ILIKE '%trustgo-driver-verification%'
        OR existing_policy.qual !~* 'bucket_id[[:space:]]*=[[:space:]]*''[^'']+'''
        OR existing_policy.qual ~* '\mOR\M'
      )
  ) THEN
    RAISE EXCEPTION
      'A broad Storage object policy exists; inspect it to ensure it cannot access the proposed private bucket before applying this migration.';
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.driver_verification_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  rejection_reason text,
  CONSTRAINT driver_verification_application_decision_check CHECK (
    (status = 'pending'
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
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_driver_verification_one_pending
  ON public.driver_verification_applications (driver_id)
  WHERE status = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS idx_driver_verification_one_approved
  ON public.driver_verification_applications (driver_id)
  WHERE status = 'approved';

CREATE INDEX IF NOT EXISTS idx_driver_verification_applications_submitted
  ON public.driver_verification_applications (submitted_at DESC);

CREATE TABLE IF NOT EXISTS public.driver_verification_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL
    REFERENCES public.driver_verification_applications(id) ON DELETE RESTRICT,
  driver_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  document_type text NOT NULL CHECK (
    document_type IN (
      'cnic_front',
      'cnic_back',
      'driving_license',
      'vehicle_registration',
      'vehicle_photo',
      'profile_photo',
      'live_selfie'
    )
  ),
  storage_path text NOT NULL UNIQUE,
  content_type text NOT NULL CHECK (
    content_type IN (
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf'
    )
  ),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT driver_verification_photo_mime_check CHECK (
    document_type NOT IN ('vehicle_photo', 'profile_photo', 'live_selfie')
    OR content_type IN ('image/jpeg', 'image/png', 'image/webp')
  )
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('driver_verification_applications', 'id', 'uuid'),
        ('driver_verification_applications', 'driver_id', 'uuid'),
        ('driver_verification_applications', 'vehicle_id', 'uuid'),
        ('driver_verification_applications', 'status', 'text'),
        ('driver_verification_applications', 'submitted_at', 'timestamp with time zone'),
        ('driver_verification_applications', 'reviewed_at', 'timestamp with time zone'),
        ('driver_verification_applications', 'reviewed_by', 'uuid'),
        ('driver_verification_applications', 'rejection_reason', 'text'),
        ('driver_verification_documents', 'id', 'uuid'),
        ('driver_verification_documents', 'application_id', 'uuid'),
        ('driver_verification_documents', 'driver_id', 'uuid'),
        ('driver_verification_documents', 'document_type', 'text'),
        ('driver_verification_documents', 'storage_path', 'text'),
        ('driver_verification_documents', 'content_type', 'text'),
        ('driver_verification_documents', 'size_bytes', 'bigint'),
        ('driver_verification_documents', 'created_at', 'timestamp with time zone')
    ) AS expected(table_name, column_name, data_type)
    WHERE NOT EXISTS (
      SELECT 1
      FROM information_schema.columns AS actual
      WHERE actual.table_schema = 'public'
        AND actual.table_name = expected.table_name
        AND actual.column_name = expected.column_name
        AND actual.data_type = expected.data_type
    )
  ) THEN
    RAISE EXCEPTION
      'Existing driver verification tables do not match the proposed schema; inspect them before continuing.';
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_driver_verification_documents_application
  ON public.driver_verification_documents (application_id, created_at DESC);

ALTER TABLE public.driver_verification_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_verification_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_verification_applications FROM PUBLIC, anon;
REVOKE ALL ON public.driver_verification_documents FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.driver_verification_applications TO authenticated;
GRANT SELECT, INSERT ON public.driver_verification_documents TO authenticated;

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
       OR NEW.status <> 'pending'
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.rejection_reason IS NOT NULL
       OR NEW.submitted_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION
        'Drivers may only submit a new pending verification application for themselves.';
    END IF;

    PERFORM pg_advisory_xact_lock(pg_catalog.hashtext(NEW.driver_id::text));

    IF NOT EXISTS (
      SELECT 1
      FROM public.users AS driver
      WHERE driver.id = NEW.driver_id
        AND driver.role::text = 'driver'
        AND driver.is_active = true
    ) OR NOT EXISTS (
      SELECT 1
      FROM public.vehicles AS vehicle
      WHERE vehicle.id = NEW.vehicle_id
        AND vehicle.driver_id = NEW.driver_id
    ) THEN
      RAISE EXCEPTION
        'An active driver and their own vehicle are required to apply.';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.driver_verification_applications AS existing
      WHERE existing.driver_id = NEW.driver_id
        AND existing.status = 'approved'
    ) THEN
      RAISE EXCEPTION
        'An approved driver must contact support before submitting another application.';
    END IF;

    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL
     OR NOT public.is_driver_verification_admin()
     OR OLD.status <> 'pending'
     OR NEW.driver_id IS DISTINCT FROM OLD.driver_id
     OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.status NOT IN ('approved', 'rejected')
     OR NEW.reviewed_by IS DISTINCT FROM auth.uid()
     OR NEW.reviewed_at IS NULL THEN
    RAISE EXCEPTION
      'Only an active administrator may make one final decision on a pending application.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_driver_verification_application()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_driver_verification_application
  ON public.driver_verification_applications;
CREATE TRIGGER trg_guard_driver_verification_application
  BEFORE INSERT OR UPDATE ON public.driver_verification_applications
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_driver_verification_application();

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
       'cnic_front',
       'cnic_back',
       'driving_license',
       'vehicle_registration',
       'vehicle_photo',
       'profile_photo',
       'live_selfie'
     )
     OR NEW.content_type NOT IN (
       'image/jpeg',
       'image/png',
       'image/webp',
       'application/pdf'
     )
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

  expected_prefix := format(
    '%s/%s/%s/',
    NEW.driver_id,
    NEW.application_id,
    NEW.document_type
  );

  IF auth.uid() IS NULL
     OR auth.uid() IS DISTINCT FROM NEW.driver_id
     OR left(NEW.storage_path, length(expected_prefix)) <> expected_prefix
     OR NOT EXISTS (
       SELECT 1
       FROM public.driver_verification_applications AS application
       WHERE application.id = NEW.application_id
         AND application.driver_id = NEW.driver_id
         AND application.status = 'pending'
     )
     OR NOT EXISTS (
       SELECT 1
       FROM storage.objects AS stored_object
       WHERE stored_object.bucket_id = 'trustgo-driver-verification'
         AND stored_object.name = NEW.storage_path
     ) THEN
    RAISE EXCEPTION
      'A driver may only register an uploaded document for their own pending application.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_driver_verification_document()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_driver_verification_document
  ON public.driver_verification_documents;
CREATE TRIGGER trg_guard_driver_verification_document
  BEFORE INSERT OR UPDATE ON public.driver_verification_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_driver_verification_document();

DROP POLICY IF EXISTS "driver_verification_applications_select_owner_or_admin"
  ON public.driver_verification_applications;
CREATE POLICY "driver_verification_applications_select_owner_or_admin"
  ON public.driver_verification_applications FOR SELECT
  TO authenticated
  USING (
    auth.uid() = driver_id
    OR public.is_driver_verification_admin()
  );

DROP POLICY IF EXISTS "driver_verification_applications_insert_owner"
  ON public.driver_verification_applications;
CREATE POLICY "driver_verification_applications_insert_owner"
  ON public.driver_verification_applications FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = driver_id
    AND status = 'pending'
    AND reviewed_at IS NULL
    AND reviewed_by IS NULL
    AND rejection_reason IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.users AS driver
      WHERE driver.id = auth.uid()
        AND driver.role::text = 'driver'
        AND driver.is_active = true
    )
  );

DROP POLICY IF EXISTS "driver_verification_documents_select_owner_or_admin"
  ON public.driver_verification_documents;
CREATE POLICY "driver_verification_documents_select_owner_or_admin"
  ON public.driver_verification_documents FOR SELECT
  TO authenticated
  USING (
    auth.uid() = driver_id
    OR public.is_driver_verification_admin()
  );

DROP POLICY IF EXISTS "driver_verification_documents_insert_owner_pending"
  ON public.driver_verification_documents;
CREATE POLICY "driver_verification_documents_insert_owner_pending"
  ON public.driver_verification_documents FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = driver_id
    AND EXISTS (
      SELECT 1
      FROM public.driver_verification_applications AS application
      WHERE application.id = application_id
        AND application.driver_id = auth.uid()
        AND application.status = 'pending'
    )
  );

DO $$
DECLARE
  bucket_public boolean;
  bucket_file_size_limit bigint;
  bucket_allowed_mime_types text[];
  expected_mime_types text[] := ARRAY[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp'
  ];
BEGIN
  SELECT bucket.public, bucket.file_size_limit, bucket.allowed_mime_types
  INTO bucket_public, bucket_file_size_limit, bucket_allowed_mime_types
  FROM storage.buckets AS bucket
  WHERE bucket.id = 'trustgo-driver-verification';

  IF FOUND THEN
    IF bucket_public IS DISTINCT FROM false
       OR bucket_file_size_limit IS DISTINCT FROM 10485760
       OR bucket_allowed_mime_types IS DISTINCT FROM expected_mime_types THEN
      RAISE EXCEPTION
        'The proposed driver verification bucket already exists with different settings; inspect it before continuing.';
    END IF;
  ELSE
    INSERT INTO storage.buckets (
      id,
      name,
      public,
      file_size_limit,
      allowed_mime_types
    )
    VALUES (
      'trustgo-driver-verification',
      'trustgo-driver-verification',
      false,
      10485760,
      expected_mime_types
    );
  END IF;
END
$$;

DROP POLICY IF EXISTS "driver_verification_storage_select_owner_or_admin"
  ON storage.objects;
CREATE POLICY "driver_verification_storage_select_owner_or_admin"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'trustgo-driver-verification'
    AND (
      public.is_driver_verification_admin()
      OR (
        (storage.foldername(name))[1] = auth.uid()::text
        AND EXISTS (
          SELECT 1
          FROM public.driver_verification_documents AS document
          WHERE document.storage_path = storage.objects.name
            AND document.driver_id = auth.uid()
        )
      )
    )
  );

DROP POLICY IF EXISTS "driver_verification_storage_insert_owner_pending"
  ON storage.objects;

CREATE OR REPLACE FUNCTION public.review_driver_verification_application(
  p_application_id uuid,
  p_decision text,
  p_rejection_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_application public.driver_verification_applications%ROWTYPE;
  v_required_type text;
  v_driver_role text;
BEGIN
  IF NOT public.is_driver_verification_admin() THEN
    RAISE EXCEPTION 'Active administrator access is required.';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'The verification decision is invalid.';
  END IF;

  IF p_decision = 'rejected'
     AND char_length(btrim(COALESCE(p_rejection_reason, ''))) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'A rejection reason between 1 and 1000 characters is required.';
  END IF;

  SELECT application.*
  INTO v_application
  FROM public.driver_verification_applications AS application
  WHERE application.id = p_application_id
  FOR UPDATE;

  IF NOT FOUND OR v_application.status <> 'pending' THEN
    RAISE EXCEPTION 'Only a pending application can receive a decision.';
  END IF;

  SELECT driver.role::text
  INTO v_driver_role
  FROM public.users AS driver
  WHERE driver.id = v_application.driver_id;

  IF v_driver_role IS DISTINCT FROM 'driver' THEN
    RAISE EXCEPTION 'The application does not belong to a driver account.';
  END IF;

  IF p_decision = 'approved' THEN
    FOREACH v_required_type IN ARRAY ARRAY[
      'cnic_front',
      'cnic_back',
      'driving_license',
      'vehicle_registration',
      'vehicle_photo',
      'profile_photo'
    ]
    LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM public.driver_verification_documents AS document
        WHERE document.application_id = v_application.id
          AND document.document_type = v_required_type
      ) THEN
        RAISE EXCEPTION 'Required verification documents are incomplete.';
      END IF;
    END LOOP;

    UPDATE public.vehicles
    SET is_verified = true
    WHERE id = v_application.vehicle_id
      AND driver_id = v_application.driver_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'The application vehicle could not be verified.';
    END IF;
  END IF;

  UPDATE public.driver_verification_applications
  SET status = p_decision,
      reviewed_at = now(),
      reviewed_by = v_admin_id,
      rejection_reason = CASE
        WHEN p_decision = 'rejected' THEN btrim(p_rejection_reason)
        ELSE NULL
      END
  WHERE id = v_application.id;

  RETURN jsonb_build_object(
    'id', v_application.id,
    'driver_id', v_application.driver_id,
    'vehicle_id', v_application.vehicle_id,
    'status', p_decision,
    'reviewed_at', now(),
    'reviewed_by', v_admin_id,
    'rejection_reason', CASE
      WHEN p_decision = 'rejected' THEN btrim(p_rejection_reason)
      ELSE NULL
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_driver_verification_application(
  uuid, text, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_driver_verification_application(
  uuid, text, text
) TO authenticated;

CREATE OR REPLACE FUNCTION public.driver_has_approved_application(
  p_driver_id uuid,
  p_vehicle_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.driver_verification_applications AS application
    INNER JOIN public.vehicles AS vehicle
      ON vehicle.id = application.vehicle_id
     AND vehicle.driver_id = application.driver_id
    WHERE application.driver_id = p_driver_id
      AND application.vehicle_id = p_vehicle_id
      AND application.status = 'approved'
      AND vehicle.is_verified = true
  );
$$;

REVOKE ALL ON FUNCTION public.driver_has_approved_application(uuid, uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.driver_can_receive_ride_request_with_verification(
  p_ride_category text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND lower(btrim(COALESCE(p_ride_category, ''))) IN (
      'standard', 'women driver', 'premium', 'suv'
    )
    AND EXISTS (
      SELECT 1
      FROM public.users AS driver
      INNER JOIN public.driver_locations AS location
        ON location.driver_id = driver.id
      WHERE driver.id = auth.uid()
        AND driver.role::text = 'driver'
        AND driver.is_active = true
        AND location.is_online = true
        AND location.is_available = true
        AND location.updated_at >= now() - interval '15 minutes'
        AND NOT EXISTS (
          SELECT 1
          FROM public.rides AS active_ride
          WHERE active_ride.driver_id = driver.id
            AND active_ride.status::text IN ('accepted', 'ongoing')
        )
        AND (
          lower(btrim(p_ride_category)) <> 'women driver'
          OR (
            lower(btrim(COALESCE(driver.gender::text, ''))) = 'female'
            AND driver.gender_verified = true
          )
        )
        AND EXISTS (
          SELECT 1
          FROM public.vehicles AS vehicle
          WHERE vehicle.driver_id = driver.id
            AND vehicle.is_verified = true
            AND public.driver_has_approved_application(driver.id, vehicle.id)
            AND (
              lower(btrim(p_ride_category)) = 'women driver'
              OR lower(btrim(COALESCE(vehicle.vehicle_type::text, ''))) =
                lower(btrim(p_ride_category))
            )
        )
    );
$$;

REVOKE ALL ON FUNCTION public.driver_can_receive_ride_request_with_verification(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_can_receive_ride_request_with_verification(text)
  TO authenticated;

DROP POLICY IF EXISTS "driver_verification_rides_select_restrictive"
  ON public.rides;
CREATE POLICY "driver_verification_rides_select_restrictive"
  ON public.rides AS RESTRICTIVE FOR SELECT
  TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status::text = 'pending'
      AND driver_id IS NULL
      AND public.driver_can_receive_ride_request_with_verification(
        COALESCE(ride_category::text, ride_type::text)
      )
    )
  );

DROP POLICY IF EXISTS "driver_verification_rides_update_restrictive"
  ON public.rides;
CREATE POLICY "driver_verification_rides_update_restrictive"
  ON public.rides AS RESTRICTIVE FOR UPDATE
  TO authenticated
  USING (
    public.is_driver_verification_admin()
    OR auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status::text = 'pending'
      AND driver_id IS NULL
      AND public.driver_can_receive_ride_request_with_verification(
        COALESCE(ride_category::text, ride_type::text)
      )
    )
  )
  WITH CHECK (
    public.is_driver_verification_admin()
    OR auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR (
      status::text = 'pending'
      AND driver_id IS NULL
      AND public.driver_can_receive_ride_request_with_verification(
        COALESCE(ride_category::text, ride_type::text)
      )
    )
  );

CREATE OR REPLACE FUNCTION public.require_approved_application_for_online()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.is_online = true OR NEW.is_available = true THEN
    IF NOT EXISTS (
        SELECT 1
        FROM public.driver_verification_applications AS application
        INNER JOIN public.vehicles AS vehicle
          ON vehicle.id = application.vehicle_id
         AND vehicle.driver_id = application.driver_id
        WHERE application.driver_id = NEW.driver_id
          AND application.status = 'approved'
          AND vehicle.is_verified = true
    ) THEN
      RAISE EXCEPTION
        'An approved driver application and verified vehicle are required to go online.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.require_approved_application_for_online()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_require_approved_application_for_online
  ON public.driver_locations;
CREATE TRIGGER trg_require_approved_application_for_online
  BEFORE INSERT OR UPDATE ON public.driver_locations
  FOR EACH ROW
  EXECUTE FUNCTION public.require_approved_application_for_online();

CREATE OR REPLACE FUNCTION public.get_nearby_approved_available_drivers_for_category(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision DEFAULT 5.0,
  p_ride_category text DEFAULT NULL,
  p_stale_minutes integer DEFAULT 15
)
RETURNS TABLE (
  driver_id uuid,
  driver_name text,
  driver_gender text,
  vehicle_type text,
  vehicle_make text,
  vehicle_model text,
  vehicle_color text,
  latitude double precision,
  longitude double precision,
  updated_at timestamptz,
  distance_km double precision
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    driver.id AS driver_id,
    driver.full_name AS driver_name,
    driver.gender::text AS driver_gender,
    selected_vehicle.vehicle_type::text AS vehicle_type,
    selected_vehicle.make AS vehicle_make,
    selected_vehicle.model AS vehicle_model,
    selected_vehicle.color AS vehicle_color,
    location.latitude,
    location.longitude,
    location.updated_at,
    round(
      public.haversine_distance_km(
        p_lat, p_lng, location.latitude, location.longitude
      )::numeric,
      2
    )::double precision AS distance_km
  FROM public.driver_locations AS location
  INNER JOIN public.users AS driver ON driver.id = location.driver_id
  INNER JOIN LATERAL (
    SELECT vehicle.vehicle_type, vehicle.make, vehicle.model, vehicle.color
    FROM public.vehicles AS vehicle
    INNER JOIN public.driver_verification_applications AS application
      ON application.vehicle_id = vehicle.id
     AND application.driver_id = driver.id
     AND application.status = 'approved'
    WHERE vehicle.driver_id = driver.id
      AND vehicle.is_verified = true
      AND (
        lower(btrim(p_ride_category)) = 'women driver'
        OR lower(btrim(COALESCE(vehicle.vehicle_type::text, ''))) =
          lower(btrim(p_ride_category))
      )
    ORDER BY vehicle.updated_at DESC
    LIMIT 1
  ) AS selected_vehicle ON true
  WHERE auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.users AS passenger
      WHERE passenger.id = auth.uid()
        AND passenger.role::text = 'passenger'
        AND passenger.is_active = true
    )
    AND p_lat BETWEEN -90 AND 90
    AND p_lng BETWEEN -180 AND 180
    AND p_radius_km > 0
    AND p_radius_km <= 100
    AND p_stale_minutes BETWEEN 1 AND 60
    AND lower(btrim(COALESCE(p_ride_category, ''))) IN (
      'standard', 'women driver', 'premium', 'suv'
    )
    AND driver.role::text = 'driver'
    AND driver.is_active = true
    AND location.is_online = true
    AND location.is_available = true
    AND location.updated_at >= now() - make_interval(mins => p_stale_minutes)
    AND public.haversine_distance_km(
      p_lat, p_lng, location.latitude, location.longitude
    ) <= p_radius_km
    AND (
      lower(btrim(p_ride_category)) <> 'women driver'
      OR (
        lower(btrim(COALESCE(driver.gender::text, ''))) = 'female'
        AND driver.gender_verified = true
      )
    )
  ORDER BY distance_km ASC;
$$;

REVOKE ALL ON FUNCTION public.get_nearby_approved_available_drivers_for_category(
  double precision, double precision, double precision, text, integer
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_nearby_approved_available_drivers_for_category(
  double precision, double precision, double precision, text, integer
) TO authenticated;

REVOKE ALL ON FUNCTION public.get_nearby_available_drivers_for_category(
  double precision, double precision, double precision, text, integer
) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.require_approved_application_for_ride_acceptance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status::text = 'accepted'
     AND (
       OLD.status::text IS DISTINCT FROM NEW.status::text
       OR OLD.driver_id IS DISTINCT FROM NEW.driver_id
       OR OLD.vehicle_id IS DISTINCT FROM NEW.vehicle_id
     )
     AND NOT public.driver_has_approved_application(NEW.driver_id, NEW.vehicle_id) THEN
    RAISE EXCEPTION
      'An approved driver application and verified vehicle are required to accept rides.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.require_approved_application_for_ride_acceptance()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_require_approved_application_for_ride_acceptance
  ON public.rides;
CREATE TRIGGER trg_require_approved_application_for_ride_acceptance
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.require_approved_application_for_ride_acceptance();
