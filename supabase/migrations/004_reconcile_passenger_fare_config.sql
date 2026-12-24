-- Correct only the four fare categories supported by the passenger app.
-- Existing AC and Comfort rows remain active and unchanged.
DO $$
DECLARE
  missing_categories text[];
BEGIN
  IF to_regclass('public.ride_fare_configs') IS NULL THEN
    RAISE EXCEPTION
      'public.ride_fare_configs is missing; apply its prerequisite migration first.';
  END IF;

  SELECT array_agg(expected.ride_category ORDER BY expected.ride_category)
  INTO missing_categories
  FROM (
    VALUES
      ('Standard'),
      ('Women Driver'),
      ('Premium'),
      ('SUV')
  ) AS expected(ride_category)
  LEFT JOIN public.ride_fare_configs AS actual
    ON actual.ride_category = expected.ride_category
  WHERE actual.ride_category IS NULL
     OR actual.is_active IS DISTINCT FROM true;

  IF missing_categories IS NOT NULL THEN
    RAISE EXCEPTION
      'Expected active fare configuration rows are missing or inactive: %',
      array_to_string(missing_categories, ', ');
  END IF;

  IF EXISTS (
    SELECT lower(trim(ride_category))
    FROM public.ride_fare_configs
    WHERE is_active = true
    GROUP BY lower(trim(ride_category))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Duplicate active ride fare categories exist; resolve them before updating fares.';
  END IF;

  UPDATE public.ride_fare_configs AS actual
  SET pricing_mode = expected.pricing_mode,
      base_fare = expected.base_fare,
      rate_per_km = expected.rate_per_km,
      updated_at = now()
  FROM (
    VALUES
      ('Standard', 'dynamic', 100.00::numeric, 35.00::numeric),
      ('Women Driver', 'dynamic', 100.00::numeric, 35.00::numeric),
      ('Premium', 'dynamic', 250.00::numeric, 60.00::numeric),
      ('SUV', 'dynamic', 500.00::numeric, 80.00::numeric)
  ) AS expected(ride_category, pricing_mode, base_fare, rate_per_km)
  WHERE actual.ride_category = expected.ride_category
    AND actual.is_active = true
    AND (actual.pricing_mode, actual.base_fare, actual.rate_per_km)
      IS DISTINCT FROM
        (expected.pricing_mode, expected.base_fare, expected.rate_per_km);
END $$;
