-- Harden immutable private messages.
--
-- Existing message rows are intentionally left untouched. This migration changes
-- only SQL privileges and RLS policies; it performs no UPDATE/DELETE/TRUNCATE.
--
-- Root cause observed in production (read-only inspection):
-- - authenticated had column UPDATE on body, is_read and updated_at;
-- - anon had column UPDATE on every messages column;
-- - permissive messages_sender_edit_own and messages_recipient_mark_read policies
--   allowed participants to update unrestricted columns. The other UPDATE guards
--   were restrictive and are represented by the replacement recipient policy.
--
-- Only the recipient may set is_read = true. No client role can edit message
-- content or message identity/metadata after insertion.

-- Remove every broad UPDATE policy for this table.
DROP POLICY IF EXISTS messages_sender_edit_own ON public.messages;
DROP POLICY IF EXISTS messages_update_guard ON public.messages;
DROP POLICY IF EXISTS messages_recipient_mark_read ON public.messages;

-- These generic policies were permissive, so their predicates could independently
-- authorize UPDATE. Recreate them as restrictive guards; their original protections
-- remain in force but can no longer grant access on their own.
DROP POLICY IF EXISTS account_not_suspended ON public.messages;
CREATE POLICY account_not_suspended
ON public.messages
AS RESTRICTIVE
FOR ALL
TO authenticated
USING (NOT public.is_user_suspended((SELECT auth.uid())))
WITH CHECK (NOT public.is_user_suspended((SELECT auth.uid())));

DROP POLICY IF EXISTS account_not_suspended_global ON public.messages;
CREATE POLICY account_not_suspended_global
ON public.messages
AS RESTRICTIVE
FOR ALL
TO authenticated
USING (NOT public.is_user_suspended((SELECT auth.uid())))
WITH CHECK (NOT public.is_user_suspended((SELECT auth.uid())));

DROP POLICY IF EXISTS registered_users_only_update ON public.messages;
CREATE POLICY registered_users_only_update
ON public.messages
AS RESTRICTIVE
FOR UPDATE
TO authenticated
USING ((SELECT (auth.jwt() ->> 'is_anonymous')) IS DISTINCT FROM 'true')
WITH CHECK ((SELECT (auth.jwt() ->> 'is_anonymous')) IS DISTINCT FROM 'true');

-- Revoke table-level and column-level UPDATE paths from client roles.
-- Column-level grants are separate ACL entries and must be revoked explicitly.
REVOKE UPDATE ON TABLE public.messages FROM PUBLIC, anon, authenticated;
REVOKE UPDATE (
  id,
  sender,
  recipient,
  subject,
  body,
  attachment_path,
  attachment_type,
  reply_to_id,
  is_read,
  is_flagged,
  created_at,
  updated_at
) ON TABLE public.messages FROM PUBLIC, anon, authenticated;

-- The only client-side UPDATE operation retained is the recipient's read receipt.
GRANT UPDATE (is_read) ON TABLE public.messages TO authenticated;

CREATE POLICY messages_recipient_mark_read
ON public.messages
AS PERMISSIVE
FOR UPDATE
TO authenticated
USING (
  recipient = (SELECT auth.uid())
  AND NOT public.is_user_suspended((SELECT auth.uid()))
  AND NOT public.is_blocked_between((SELECT auth.uid()), sender)
  AND ((SELECT (auth.jwt() ->> 'is_anonymous')) IS DISTINCT FROM 'true')
)
WITH CHECK (
  recipient = (SELECT auth.uid())
  AND is_read IS TRUE
  AND NOT public.is_user_suspended((SELECT auth.uid()))
  AND NOT public.is_blocked_between((SELECT auth.uid()), sender)
  AND ((SELECT (auth.jwt() ->> 'is_anonymous')) IS DISTINCT FROM 'true')
);

COMMENT ON POLICY messages_recipient_mark_read ON public.messages IS
  'Only the recipient may set is_read to true; column privileges prevent all other field changes.';
