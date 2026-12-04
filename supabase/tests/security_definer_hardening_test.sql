BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

SELECT plan(5);

SELECT is(
  (
    SELECT count(*)::integer
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.prosecdef
      AND n.nspname IN ('public', 'private')
      AND coalesce(array_to_string(p.proconfig, ','), '') NOT LIKE '%search_path=""%'
  ),
  0,
  'all application SECURITY DEFINER functions use an empty search_path'
);

SELECT ok(
  has_function_privilege('anon', 'public.get_public_friend_count(uuid)', 'EXECUTE'),
  'public friend count remains callable by anonymous visitors'
);
SELECT ok(
  position('is_private' in pg_get_functiondef('public.get_public_friend_count(uuid)'::regprocedure)) > 0,
  'public friend count filters private profiles'
);

SELECT ok(
  has_function_privilege('anon', 'public.get_public_friendship_activity()', 'EXECUTE'),
  'public friendship activity remains callable by anonymous visitors'
);
SELECT ok(
  position('is_private' in pg_get_functiondef('public.get_public_friendship_activity()'::regprocedure)) > 0
    AND position('public.blocks' in pg_get_functiondef('public.get_public_friendship_activity()'::regprocedure)) > 0,
  'public friendship activity filters private profiles and blocked pairs'
);

SELECT * FROM finish();
ROLLBACK;
