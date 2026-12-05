-- Restrict read receipts to the recipient without granting recipients the ability
-- to rewrite message content. SECURITY DEFINER RPC performs only this one action.
REVOKE ALL ON TABLE public.messages FROM anon;
REVOKE UPDATE (is_read) ON TABLE public.messages FROM authenticated;

DROP POLICY IF EXISTS messages_recipient_mark_read ON public.messages;

CREATE OR REPLACE FUNCTION public.mark_messages_read(p_message_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  affected integer;
  caller uuid := auth.uid();
BEGIN
  IF caller IS NULL OR coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'true' THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF public.is_user_suspended(caller) THEN
    RAISE EXCEPTION 'Account is suspended' USING ERRCODE = '42501';
  END IF;

  UPDATE public.messages AS m
  SET is_read = true,
      updated_at = now()
  WHERE m.id = ANY (coalesce(p_message_ids, ARRAY[]::uuid[]))
    AND m.recipient = caller
    AND coalesce(m.is_read, false) = false
    AND NOT public.is_blocked_between(caller, m.sender);

  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_messages_read(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_messages_read(uuid[]) TO authenticated, service_role;
