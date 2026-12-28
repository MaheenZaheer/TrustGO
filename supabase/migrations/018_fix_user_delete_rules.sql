-- 018_fix_user_delete_rules.sql
-- Fix delete rules on every foreign key in public that points to
-- auth.users(id) or public.users(id).
--
-- Rule:
--   * Nullable column: ON DELETE SET NULL (other users' data points to it).
--   * NOT NULL column: ON DELETE CASCADE (the row belongs to that user).
--
-- The migration reads the live constraints from pg_constraint, so it also
-- fixes constraints whose names or current rules differ from the migrations.
-- It is safe to run again: it changes a key only when its rule is wrong.

DO $$
DECLARE
  r record;
  v_rule_type text;
  v_rule_sql text;
BEGIN
  FOR r IN
    SELECT
      c.conname,
      tn.nspname AS table_schema,
      tc.relname AS table_name,
      rn.nspname AS ref_schema,
      rc.relname AS ref_table,
      c.confdeltype::text AS current_rule,
      EXISTS (
        SELECT 1
        FROM unnest(c.conkey) AS k(attnum)
        JOIN pg_attribute AS a
          ON a.attrelid = c.conrelid
         AND a.attnum = k.attnum
        WHERE a.attnotnull
      ) AS has_not_null,
      (
        SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord)
        FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute AS a
          ON a.attrelid = c.conrelid
         AND a.attnum = k.attnum
      ) AS columns_sql,
      (
        SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord)
        FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute AS a
          ON a.attrelid = c.confrelid
         AND a.attnum = k.attnum
      ) AS ref_columns_sql
    FROM pg_constraint AS c
    JOIN pg_class AS tc ON tc.oid = c.conrelid
    JOIN pg_namespace AS tn ON tn.oid = tc.relnamespace
    JOIN pg_class AS rc ON rc.oid = c.confrelid
    JOIN pg_namespace AS rn ON rn.oid = rc.relnamespace
    WHERE c.contype = 'f'
      AND tn.nspname = 'public'
      AND (
        (rn.nspname = 'auth' AND rc.relname = 'users')
        OR (rn.nspname = 'public' AND rc.relname = 'users')
      )
  LOOP
    v_rule_type := CASE WHEN r.has_not_null THEN 'c' ELSE 'n' END;

    IF r.current_rule = v_rule_type THEN
      CONTINUE;
    END IF;

    v_rule_sql := CASE v_rule_type
      WHEN 'c' THEN 'ON DELETE CASCADE'
      ELSE 'ON DELETE SET NULL'
    END;

    EXECUTE format(
      'ALTER TABLE %I.%I DROP CONSTRAINT %I',
      r.table_schema,
      r.table_name,
      r.conname
    );

    EXECUTE format(
      'ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%s) REFERENCES %I.%I (%s) %s',
      r.table_schema,
      r.table_name,
      r.conname,
      r.columns_sql,
      r.ref_schema,
      r.ref_table,
      r.ref_columns_sql,
      v_rule_sql
    );

    RAISE NOTICE 'Changed %.%.% to %',
      r.table_schema, r.table_name, r.conname, v_rule_sql;
  END LOOP;
END
$$;
