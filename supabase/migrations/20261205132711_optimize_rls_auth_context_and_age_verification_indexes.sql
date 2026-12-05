-- Performance-only rewrite: preserve every existing RLS policy's table,
-- command, roles, permissive/restrictive mode, USING and WITH CHECK logic,
-- while evaluating auth context functions once per statement.
DO $$
DECLARE
  p record;
  new_qual text;
  new_check text;
  roles_sql text;
  create_sql text;
BEGIN
  FOR p IN
    SELECT *
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        coalesce(qual, '') ~ 'auth\.(uid|jwt|role)\(\)'
        OR coalesce(with_check, '') ~ 'auth\.(uid|jwt|role)\(\)'
      )
  LOOP
    new_qual := CASE WHEN p.qual IS NULL THEN NULL ELSE
      replace(replace(replace(p.qual,
        'auth.uid()', '(select auth.uid())'),
        'auth.jwt()', '(select auth.jwt())'),
        'auth.role()', '(select auth.role())')
      END;
    new_check := CASE WHEN p.with_check IS NULL THEN NULL ELSE
      replace(replace(replace(p.with_check,
        'auth.uid()', '(select auth.uid())'),
        'auth.jwt()', '(select auth.jwt())'),
        'auth.role()', '(select auth.role())')
      END;
    roles_sql := array_to_string(p.roles, ', ');

    EXECUTE format('DROP POLICY %I ON %I.%I',
      p.policyname, p.schemaname, p.tablename);

    create_sql := format(
      'CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s',
      p.policyname, p.schemaname, p.tablename,
      p.permissive, p.cmd, roles_sql
    );
    IF new_qual IS NOT NULL THEN
      create_sql := create_sql || format(' USING (%s)', new_qual);
    END IF;
    IF new_check IS NOT NULL THEN
      create_sql := create_sql || format(' WITH CHECK (%s)', new_check);
    END IF;
    EXECUTE create_sql;
  END LOOP;
END $$;

-- Cover the two foreign keys reported by the Supabase advisor.
CREATE INDEX IF NOT EXISTS perchance_age_verifications_invited_by_idx
  ON public.perchance_age_verifications (invited_by);
CREATE INDEX IF NOT EXISTS perchance_age_verifications_reviewer_id_idx
  ON public.perchance_age_verifications (reviewer_id);
