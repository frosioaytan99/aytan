-- Restrict exposed SECURITY DEFINER RPCs. Trigger execution is unaffected by
-- EXECUTE grants; trusted backend operations retain service_role access.
-- Age/minor/adult/18+ and Perchance objects are deliberately not changed.

do $$
declare fn record;
begin
  for fn in
    select p.proname, pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    execute format('revoke execute on function public.%I(%s) from public, anon, authenticated', fn.proname, fn.args);
    execute format('grant execute on function public.%I(%s) to service_role', fn.proname, fn.args);
  end loop;
end $$;

-- Authenticated RPCs whose implementations explicitly bind their effects or
-- reads to auth.uid() (or enforce a server-side membership/role check).
grant execute on function public.can_view_member(uuid) to authenticated;
grant execute on function public.create_group_chat(text) to authenticated;
grant execute on function public.get_photo_view_count(text, uuid) to authenticated;
grant execute on function public.get_profile_view_count(uuid) to authenticated;
grant execute on function public.get_site_stats() to authenticated;
grant execute on function public.has_app_role(uuid, text) to authenticated;
grant execute on function public.invite_community_member(uuid, uuid) to authenticated;
grant execute on function public.invite_group_chat_member(uuid, uuid) to authenticated;
grant execute on function public.is_blocked_between(uuid, uuid) to authenticated;
grant execute on function public.is_community_member(uuid) to authenticated;
grant execute on function public.is_user_suspended(uuid) to authenticated;
grant execute on function public.record_site_visit() to authenticated;
grant execute on function public.respond_community_invite(uuid, boolean) to authenticated;

-- These two RPCs intentionally expose only aggregate/activity information
-- already limited to public profiles by their SQL definitions.
grant execute on function public.get_public_friend_count(uuid) to anon, authenticated;
grant execute on function public.get_public_friendship_activity() to anon, authenticated;

-- Prevent arbitrary cross-account role/block/suspension probing through RPC.
create or replace function public.has_app_role(_user_id uuid, _role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when auth.role() = 'service_role' then exists (
      select 1 from public.user_roles where user_id = _user_id and role = _role
    )
    when auth.uid() is null or _user_id is distinct from auth.uid() then false
    else exists (
      select 1 from public.user_roles where user_id = auth.uid() and role = _role
    )
  end;
$function$;

create or replace function public.is_blocked_between(user_a uuid, user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when auth.role() = 'service_role' then exists (
      select 1 from public.blocks b
      where (b.blocker_id = user_a and b.blocked_id = user_b)
         or (b.blocker_id = user_b and b.blocked_id = user_a)
    )
    when auth.uid() is null or (auth.uid() <> user_a and auth.uid() <> user_b) then false
    else exists (
      select 1 from public.blocks b
      where (b.blocker_id = user_a and b.blocked_id = user_b)
         or (b.blocker_id = user_b and b.blocked_id = user_a)
    )
  end;
$function$;

create or replace function public.is_user_suspended(target_id uuid)
returns boolean
language sql
stable
security definer
set search_path = 'pg_catalog', 'public'
as $function$
  select case
    when auth.role() = 'service_role' then exists (
      select 1 from public.account_suspensions s where s.user_id = target_id
    )
    when auth.uid() is null or target_id is distinct from auth.uid() then false
    else exists (
      select 1 from public.account_suspensions s where s.user_id = auth.uid()
    )
  end;
$function$;

-- Re-assert the intended execute grants after replacing the functions.
revoke execute on function public.has_app_role(uuid, text) from public, anon;
grant execute on function public.has_app_role(uuid, text) to authenticated, service_role;
revoke execute on function public.is_blocked_between(uuid, uuid) from public, anon;
grant execute on function public.is_blocked_between(uuid, uuid) to authenticated, service_role;
revoke execute on function public.is_user_suspended(uuid) from public, anon;
grant execute on function public.is_user_suspended(uuid) to authenticated, service_role;

-- Keep public friendship widgets privacy-aware without relying on auth.uid()
-- inside a nested SECURITY DEFINER call (which is NULL for anonymous visitors).
create or replace function public.get_public_friendship_activity()
returns table(id uuid, sender_id uuid, recipient_id uuid, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $function$
  select fr.id, fr.sender_id, fr.recipient_id, fr.updated_at
  from public.friend_requests fr
  join public.profiles ps on ps.id = fr.sender_id
  join public.profiles pr on pr.id = fr.recipient_id
  where fr.status = 'accepted'
    and coalesce(ps.is_private, false) = false
    and coalesce(pr.is_private, false) = false
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = fr.sender_id and b.blocked_id = fr.recipient_id)
         or (b.blocker_id = fr.recipient_id and b.blocked_id = fr.sender_id)
    )
  order by fr.updated_at desc
  limit 30;
$function$;

create or replace function public.get_public_friend_count(target_profile uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when not exists (
      select 1 from public.profiles p
      where p.id = target_profile and coalesce(p.is_private, false) = false
    ) then 0
    else (
      select count(distinct case when fr.sender_id = target_profile then fr.recipient_id else fr.sender_id end)::integer
      from public.friend_requests fr
      where fr.status = 'accepted'
        and (fr.sender_id = target_profile or fr.recipient_id = target_profile)
    )
  end;
$function$;
revoke execute on function public.get_public_friendship_activity() from public;
grant execute on function public.get_public_friendship_activity() to anon, authenticated, service_role;
revoke execute on function public.get_public_friend_count(uuid) from public;
grant execute on function public.get_public_friend_count(uuid) to anon, authenticated, service_role;
