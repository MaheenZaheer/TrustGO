-- Add ride lifecycle labels in an isolated migration transaction.
-- Commit this file before running 001, which uses these labels in policies and triggers.

DO $$
DECLARE
  v_data_type text;
  v_type_name text;
  v_type_schema text;
  v_status text;
BEGIN
  SELECT data_type, udt_name, udt_schema
  INTO v_data_type, v_type_name, v_type_schema
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'rides'
    AND column_name = 'status';

  IF v_data_type IS NULL THEN
    RAISE EXCEPTION 'Expected public.rides.status before adding ride lifecycle values.';
  END IF;

  IF v_data_type = 'USER-DEFINED' THEN
    FOREACH v_status IN ARRAY
      ARRAY['pending', 'accepted', 'ongoing', 'completed', 'cancelled']
    LOOP
      EXECUTE format(
        'ALTER TYPE %I.%I ADD VALUE IF NOT EXISTS %L',
        v_type_schema,
        v_type_name,
        v_status
      );
    END LOOP;
  ELSIF v_data_type IN ('text', 'character varying', 'character') THEN
    RETURN;
  ELSE
    RAISE EXCEPTION 'Unsupported public.rides.status type: %', v_data_type;
  END IF;
END $$;
