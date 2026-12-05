-- Weshbien2: harden profile-age integrity and future object privileges.
-- This does NOT restore the removed 18+ gate for the Individuel area.
-- Age remains self-declared; this only prevents an existing non-null age from
-- being silently changed later through a normal authenticated client session.
-- Trusted server-side service_role operations can still correct a value.

create or replace function public.prevent_self_age_change()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if auth.uid() = old.id
     and old.age is not null
     and new.age is distinct from old.age then
    raise exception 'La modification de l’âge doit passer par une vérification autorisée.'
      using errcode = '42501';
  end if;

  return new;
end;
$function$;

drop trigger if exists profiles_prevent_self_age_change on public.profiles;
create trigger profiles_prevent_self_age_change
before update of age on public.profiles
for each row
execute function public.prevent_self_age_change();

revoke execute on function public.prevent_self_age_change() from public, anon, authenticated;

-- Fail closed for objects created later by either migration/object owner.
-- Existing table/function grants are not changed by ALTER DEFAULT PRIVILEGES.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;

alter default privileges for role supabase_admin in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role supabase_admin in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role supabase_admin in schema public
  revoke execute on functions from public, anon, authenticated;

-- Keep the public friend-count RPC, but do not count relationships that are
-- blocked by either participant. Its output remains aggregate-only and only
-- for profiles explicitly marked public.
create or replace function public.get_public_friend_count(target_profile uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when not exists (
      select 1
      from public.profiles p
      where p.id = target_profile
        and coalesce(p.is_private, false) = false
    ) then 0
    else (
      select count(distinct case
        when fr.sender_id = target_profile then fr.recipient_id
        else fr.sender_id
      end)::integer
      from public.friend_requests fr
      where fr.status = 'accepted'
        and (fr.sender_id = target_profile or fr.recipient_id = target_profile)
        and not exists (
          select 1
          from public.blocks b
          where (b.blocker_id = fr.sender_id and b.blocked_id = fr.recipient_id)
             or (b.blocker_id = fr.recipient_id and b.blocked_id = fr.sender_id)
        )
    )
  end;
$function$;

revoke execute on function public.get_public_friend_count(uuid) from public;
grant execute on function public.get_public_friend_count(uuid) to anon, authenticated, service_role;
