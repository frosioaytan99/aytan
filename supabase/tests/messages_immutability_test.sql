BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

SELECT plan(15);

-- Fixed UUIDs are safe because this test transaction is rolled back.
INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data
) VALUES
  ('10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'messages-sender-rls@test.invalid', '', now(), '{}'::jsonb, '{}'::jsonb),
  ('10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'messages-recipient-rls@test.invalid', '', now(), '{}'::jsonb, '{}'::jsonb),
  ('10000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'messages-outsider-rls@test.invalid', '', now(), '{}'::jsonb, '{}'::jsonb);

-- The message insert is test setup only. Suppress production notification/push
-- triggers for the fixture; the enclosing transaction rolls back everything.
ALTER TABLE public.messages DISABLE TRIGGER USER;
INSERT INTO public.messages (
  id, sender, recipient, subject, body, is_read
) VALUES (
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002',
  'RLS test',
  'Original message body',
  false
);
ALTER TABLE public.messages ENABLE TRIGGER USER;

-- Column grants: authenticated can update only the read receipt.
SELECT ok(
  has_column_privilege('authenticated', 'public.messages', 'is_read', 'UPDATE'),
  'authenticated retains UPDATE on is_read'
);
SELECT ok(
  NOT has_column_privilege('authenticated', 'public.messages', 'body', 'UPDATE'),
  'authenticated cannot UPDATE body'
);
SELECT ok(
  NOT has_column_privilege('authenticated', 'public.messages', 'updated_at', 'UPDATE'),
  'authenticated cannot UPDATE updated_at'
);
SELECT ok(
  NOT has_column_privilege('authenticated', 'public.messages', 'sender', 'UPDATE'),
  'authenticated cannot UPDATE sender'
);
SELECT ok(
  NOT has_column_privilege('anon', 'public.messages', 'body', 'UPDATE'),
  'anon cannot UPDATE body'
);
SELECT ok(
  NOT has_column_privilege('anon', 'public.messages', 'is_read', 'UPDATE'),
  'anon cannot UPDATE is_read'
);

-- Recipient: marking as read succeeds and actually changes the stored row.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}', true);

SELECT lives_ok(
  $$UPDATE public.messages SET is_read = true WHERE id = '20000000-0000-4000-8000-000000000001'$$,
  'recipient can mark a received message as read'
);
SELECT is(
  (SELECT is_read FROM public.messages WHERE id = '20000000-0000-4000-8000-000000000001'),
  true,
  'recipient read receipt is persisted'
);
SELECT throws_ok(
  $$UPDATE public.messages SET body = 'forged by recipient' WHERE id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  NULL,
  'recipient cannot edit message content'
);
SELECT throws_ok(
  $$UPDATE public.messages SET is_read = false WHERE id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  NULL,
  'recipient cannot undo the read receipt'
);

-- Sender: cannot forge the content or manipulate the recipient read state.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}', true);

SELECT throws_ok(
  $$UPDATE public.messages SET body = 'forged by sender' WHERE id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  NULL,
  'sender cannot edit a sent message'
);
SELECT is_empty(
  $$UPDATE public.messages SET is_read = true WHERE id = '20000000-0000-4000-8000-000000000001' RETURNING id$$,
  'sender cannot set the recipient read receipt'
);

-- An unrelated authenticated account cannot change the read receipt either.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000003', true);
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":false}', true);

SELECT is_empty(
  $$UPDATE public.messages SET is_read = true WHERE id = '20000000-0000-4000-8000-000000000001' RETURNING id$$,
  'unrelated user cannot change the read receipt'
);

-- Verify content was never modified by the denied attempts.
RESET ROLE;
SELECT is(
  (SELECT body FROM public.messages WHERE id = '20000000-0000-4000-8000-000000000001'),
  'Original message body',
  'message body remains unchanged'
);

SELECT is(
  (
    SELECT count(*)::integer
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.prosecdef
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND pg_get_functiondef(p.oid) ~* '(insert[[:space:]]+into|update|delete[[:space:]]+from)[[:space:]]+(public[.])?messages'
  ),
  0,
  'no client-callable SECURITY DEFINER function contains direct DML against messages'
);

SELECT * FROM finish();
ROLLBACK;
