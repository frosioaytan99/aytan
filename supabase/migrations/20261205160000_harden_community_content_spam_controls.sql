-- Database-level anti-spam guard for direct Supabase Data API writes.
-- The trigger returns NULL (rather than raising) for blocked rows so the
-- atomic rate-limit event and moderation log commit with the transaction.

create or replace function public.is_suspicious_social_link(p_content text)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select
    coalesce(p_content, '') ~* '(https?://|www\.)[^[:space:]<>]*(bit[.]ly|tinyurl[.]com|t[.]co|goo[.]gl|is[.]gd|cutt[.]ly|rb[.]gy|shorturl[.]at|rebrand[.]ly|ow[.]ly|buff[.]ly)([/?:#]|$)'
    or coalesce(p_content, '') ~* '(https?://|www\.)[^[:space:]<>]*xn--'
    or coalesce(p_content, '') ~* 'https?://([0-9]{1,3}[.]){3}[0-9]{1,3}([/:?#]|$)'
    or coalesce(p_content, '') ~* 'https?://[^/[:space:]@]+@'
    or (
      coalesce(p_content, '') ~* '(https?://|www\.)[^[:space:]<>]+'
      and coalesce(p_content, '') ~* '(mot de passe|password|wallet|seed phrase|phrase de récupération|vérifie ton compte|compte suspendu|cadeau gratuit|gagnez|récompense immédiate|support officiel)'
    );
$$;

revoke all on function public.is_suspicious_social_link(text) from public, anon, authenticated;

create or replace function public.guard_social_content_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_payload jsonb := to_jsonb(new);
  v_actor_field text;
  v_content text;
  v_normalized text;
  v_limit integer;
  v_window_seconds integer;
  v_allowed boolean;
  v_reason text;
begin
  -- Trusted server-side service-role writes have no end-user auth.uid().
  if v_actor is null then
    return new;
  end if;

  v_actor_field := coalesce(v_payload ->> 'author_id', v_payload ->> 'user_id', v_payload ->> 'created_by');
  if v_actor_field is distinct from v_actor::text then
    return null;
  end if;

  v_content := left(concat_ws(' ', v_payload ->> 'title', v_payload ->> 'body', v_payload ->> 'name', v_payload ->> 'description'), 6000);

  case tg_table_name
    when 'posts' then v_limit := 5; v_window_seconds := 600;
    when 'post_comments' then v_limit := 12; v_window_seconds := 600;
    when 'community_messages' then v_limit := 20; v_window_seconds := 600;
    when 'photo_comments' then v_limit := 10; v_window_seconds := 600;
    when 'questions' then v_limit := 3; v_window_seconds := 600;
    when 'question_answers' then v_limit := 12; v_window_seconds := 600;
    when 'forum_topics' then v_limit := 3; v_window_seconds := 600;
    when 'forum_replies' then v_limit := 12; v_window_seconds := 600;
    when 'communities' then v_limit := 2; v_window_seconds := 3600;
    else return new;
  end case;

  -- Each content type has its own cap, plus a shared cross-feature cap.
  begin
    v_allowed := public.consume_api_rate_limit(
      'social-content:' || tg_table_name || ':' || v_actor::text,
      v_limit,
      v_window_seconds
    );
  exception when others then
    v_allowed := false;
  end;
  if not coalesce(v_allowed, false) then
    v_reason := 'rate_limit';
  else
    begin
      v_allowed := public.consume_api_rate_limit('social-content-global:' || v_actor::text, 40, 600);
    exception when others then
      v_allowed := false;
    end;
    if not coalesce(v_allowed, false) then
      v_reason := 'global_rate_limit';
    end if;
  end if;

  if v_reason is null and public.is_suspicious_social_link(v_content) then
    v_reason := 'suspicious_link';
  end if;

  if v_reason is null and length(btrim(v_content)) > 0 then
    v_normalized := lower(regexp_replace(btrim(v_content), '[[:space:]]+', ' ', 'g'));
    begin
      v_allowed := public.consume_api_rate_limit(
        'social-content-duplicate:' || v_actor::text || ':' || md5(v_normalized),
        2,
        600
      );
    exception when others then
      v_allowed := false;
    end;
    if not coalesce(v_allowed, false) then
      v_reason := 'repeated_content';
    end if;
  end if;

  if v_reason is not null then
    -- Logging is best-effort; the insert is still blocked if logging is unavailable.
    begin
      insert into public.ai_moderation_logs (
        user_id, content, allowed, flagged, categories, category_scores, decision, context
      ) values (
        v_actor,
        coalesce(nullif(v_content, ''), '[contenu vide ou média seul]'),
        false,
        true,
        jsonb_build_object('spam', true, 'suspicious_link', v_reason = 'suspicious_link'),
        '{}'::jsonb,
        'automatic',
        jsonb_build_object('source', 'database_guard', 'table', tg_table_name, 'reason', v_reason)
      );
    exception when others then
      null;
    end;
    -- Returning NULL suppresses only this row and commits the rate-limit event.
    return null;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_social_content_insert() from public, anon, authenticated;

drop trigger if exists guard_social_content_insert on public.posts;
create trigger guard_social_content_insert before insert on public.posts
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.post_comments;
create trigger guard_social_content_insert before insert on public.post_comments
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.community_messages;
create trigger guard_social_content_insert before insert on public.community_messages
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.photo_comments;
create trigger guard_social_content_insert before insert on public.photo_comments
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.questions;
create trigger guard_social_content_insert before insert on public.questions
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.question_answers;
create trigger guard_social_content_insert before insert on public.question_answers
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.forum_topics;
create trigger guard_social_content_insert before insert on public.forum_topics
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.forum_replies;
create trigger guard_social_content_insert before insert on public.forum_replies
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.communities;
create trigger guard_social_content_insert before insert on public.communities
for each row execute function public.guard_social_content_insert();
