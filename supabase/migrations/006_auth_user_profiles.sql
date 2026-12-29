-- Create a public profile for every new Supabase Auth account.
-- Public signup metadata is editable by the user and is never an authority for
-- privileged roles. Driver/admin access must come from trusted app_metadata.
CREATE OR REPLACE FUNCTION public.create_profile_for_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
BEGIN
  v_role := CASE
    WHEN NEW.raw_app_meta_data ->> 'role' IN ('admin', 'driver')
      THEN NEW.raw_app_meta_data ->> 'role'
    ELSE 'passenger'
  END;

  INSERT INTO public.users (id, email, full_name, phone, role, is_active)
  SELECT profile.id, profile.email, profile.full_name, profile.phone,
         profile.role, profile.is_active
  FROM jsonb_populate_record(
    NULL::public.users,
    jsonb_build_object(
      'id', NEW.id,
      'email', COALESCE(NEW.email, ''),
      'full_name', COALESCE(
        NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
        split_part(COALESCE(NEW.email, ''), '@', 1)
      ),
      'phone', COALESCE(NEW.raw_user_meta_data ->> 'phone', ''),
      'role', v_role,
      'is_active', true,
      'created_at', now(),
      'updated_at', now()
    )
  ) AS profile
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.create_profile_for_auth_user() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_profile_for_auth_user() FROM anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_create_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_create_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.create_profile_for_auth_user();
