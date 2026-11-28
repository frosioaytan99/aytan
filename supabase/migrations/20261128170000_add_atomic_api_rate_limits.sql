-- Atomic per-user API rate limiting for expensive server-side routes.
-- This migration does not alter account-age or minor/adult functionality.

create table if not exists public.api_rate_limit_events (
  bucket text not null,
  created_at timestamptz not null default now()
);

create index if not exists api_rate_limit_events_bucket_created_at_idx
  on public.api_rate_limit_events (bucket, created_at desc);

alter table public.api_rate_limit_events enable row level security;
revoke all on table public.api_rate_limit_events from public, anon, authenticated;
grant select, insert, delete on table public.api_rate_limit_events to service_role;

create or replace function public.consume_api_rate_limit(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  if p_bucket is null or length(p_bucket) < 3 or length(p_bucket) > 128
     or p_limit < 1 or p_limit > 1000
     or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid_rate_limit_arguments';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_bucket, 0));

  select count(*)::integer
    into v_count
    from public.api_rate_limit_events
   where bucket = p_bucket
     and created_at > now() - make_interval(secs => p_window_seconds);

  if v_count >= p_limit then
    return false;
  end if;

  insert into public.api_rate_limit_events(bucket) values (p_bucket);

  -- Opportunistic bounded cleanup; old records are never needed for decisions.
  delete from public.api_rate_limit_events
   where bucket = p_bucket
     and created_at < now() - interval '1 day';

  return true;
end;
$$;

revoke all on function public.consume_api_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_api_rate_limit(text, integer, integer) to service_role;
