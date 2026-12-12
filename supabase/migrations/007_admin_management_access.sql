-- Allow only active persisted admins to read platform management records.
-- Existing owner/driver policies remain unchanged for all other users.

DO $$
BEGIN
  IF to_regclass('public.users') IS NULL
     OR to_regclass('public.vehicles') IS NULL
     OR to_regclass('public.rides') IS NULL THEN
    RAISE EXCEPTION
      'Admin access prerequisites are missing; inspect the existing schema before applying this migration.';
  END IF;

  IF to_regprocedure('public.is_driver_verification_admin()') IS NULL THEN
    RAISE EXCEPTION
      'The persisted-admin check from migration 005 is required before applying this migration.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc AS admin_check
    WHERE admin_check.oid =
      to_regprocedure('public.is_driver_verification_admin()')
      AND admin_check.prosecdef = true
      AND pg_get_functiondef(admin_check.oid) ILIKE '%auth.uid()%'
      AND pg_get_functiondef(admin_check.oid) ILIKE '%role::text = ''admin''%'
      AND pg_get_functiondef(admin_check.oid) ILIKE '%is_active = true%'
  ) THEN
    RAISE EXCEPTION
      'The persisted-admin check must be SECURITY DEFINER and validate the active public.users admin role.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('users', 'id'),
        ('users', 'full_name'),
        ('users', 'email'),
        ('users', 'role'),
        ('users', 'is_active'),
        ('vehicles', 'id'),
        ('vehicles', 'driver_id'),
        ('vehicles', 'vehicle_type'),
        ('vehicles', 'make'),
        ('vehicles', 'model'),
        ('vehicles', 'color'),
        ('vehicles', 'is_verified'),
        ('rides', 'id'),
        ('rides', 'passenger_id'),
        ('rides', 'driver_id'),
        ('rides', 'status'),
        ('rides', 'pickup_address'),
        ('rides', 'destination_address'),
        ('rides', 'ride_category'),
        ('rides', 'ride_type'),
        ('rides', 'distance_km'),
        ('rides', 'final_fare'),
        ('rides', 'created_at'),
        ('rides', 'requested_at'),
        ('rides', 'accepted_at'),
        ('rides', 'started_at'),
        ('rides', 'completed_at'),
        ('rides', 'cancelled_at')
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
      'Admin management columns do not match the reviewed TrustGO schema.';
  END IF;

  IF EXISTS (
    SELECT table_name
    FROM (
      VALUES ('users'), ('vehicles'), ('rides')
    ) AS expected(table_name)
    WHERE NOT EXISTS (
      SELECT 1
      FROM pg_class AS relation
      JOIN pg_namespace AS schema_name
        ON schema_name.oid = relation.relnamespace
      WHERE schema_name.nspname = 'public'
        AND relation.relname = expected.table_name
        AND relation.relrowsecurity = true
    )
  ) THEN
    RAISE EXCEPTION
      'RLS must be enabled on users, vehicles, and rides before granting admin access.';
  END IF;
END
$$;

DROP POLICY IF EXISTS "users_select_admin_management" ON public.users;
CREATE POLICY "users_select_admin_management"
  ON public.users FOR SELECT
  TO authenticated
  USING (public.is_driver_verification_admin());

DROP POLICY IF EXISTS "vehicles_select_admin_management" ON public.vehicles;
CREATE POLICY "vehicles_select_admin_management"
  ON public.vehicles FOR SELECT
  TO authenticated
  USING (public.is_driver_verification_admin());

DROP POLICY IF EXISTS "rides_select_admin_management" ON public.rides;
CREATE POLICY "rides_select_admin_management"
  ON public.rides FOR SELECT
  TO authenticated
  USING (public.is_driver_verification_admin());
