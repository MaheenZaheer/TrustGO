-- Add supported passenger ride types in an isolated migration transaction.
-- Commit this file before 002 uses these labels in triggers and fare rules.

DO $$
DECLARE
  v_data_type text;
  v_type_name text;
  v_type_schema text;
  v_ride_type text;
BEGIN
  SELECT data_type, udt_name, udt_schema
  INTO v_data_type, v_type_name, v_type_schema
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'rides'
    AND column_name = 'ride_type';

  IF v_data_type IS NULL THEN
    RAISE EXCEPTION 'Expected public.rides.ride_type before adding passenger ride types.';
  END IF;

  IF v_data_type = 'USER-DEFINED' THEN
    FOREACH v_ride_type IN ARRAY
      ARRAY['Standard', 'Women Driver', 'Premium', 'SUV']
    LOOP
      EXECUTE format(
        'ALTER TYPE %I.%I ADD VALUE IF NOT EXISTS %L',
        v_type_schema,
        v_type_name,
        v_ride_type
      );
    END LOOP;
  ELSIF v_data_type IN ('text', 'character varying', 'character') THEN
    RETURN;
  ELSE
    RAISE EXCEPTION 'Unsupported public.rides.ride_type type: %', v_data_type;
  END IF;
END $$;
