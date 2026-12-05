-- Create a public profile for every new Supabase Auth account.
-- The role is limited to the two public signup roles; admin is never accepted
-- from user metadata.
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
    WHEN NEW.raw_user_meta_data ->> 'role' = 'driver' THEN 'driver'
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
      'is_active', true
    )
  ) AS profile
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(NULLIF(public.users.email, ''), EXCLUDED.email),
    full_name = COALESCE(NULLIF(public.users.full_name, ''), EXCLUDED.full_name),
    phone = COALESCE(NULLIF(public.users.phone, ''), EXCLUDED.phone),
    role = CASE
      WHEN public.users.role::text = 'admin' THEN public.users.role
      ELSE EXCLUDED.role
    END;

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
