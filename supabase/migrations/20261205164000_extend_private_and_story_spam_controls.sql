-- Extend the social-content guard to private messages, group chats, stories and statuses.
-- Replaces the existing trigger function without weakening its existing coverage.

create or replace function public.guard_social_content_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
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
  if v_actor is null then
    return new;
  end if;

  v_actor_field := coalesce(
    v_payload ->> 'author_id',
    v_payload ->> 'user_id',
    v_payload ->> 'created_by',
    v_payload ->> 'sender_id',
    v_payload ->> 'sender'
  );
  if v_actor_field is distinct from v_actor::text then
    return null;
  end if;

  v_content := left(concat_ws(
    ' ',
    v_payload ->> 'title',
    v_payload ->> 'body',
    v_payload ->> 'name',
    v_payload ->> 'description',
    v_payload ->> 'caption',
    case when nullif(v_payload ->> 'body', '') is not null then v_payload ->> 'subject' end
  ), 6000);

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
    when 'group_chat_messages' then v_limit := 20; v_window_seconds := 600;
    when 'messages' then v_limit := 30; v_window_seconds := 600;
    when 'stories' then v_limit := 4; v_window_seconds := 600;
    when 'member_statuses' then v_limit := 4; v_window_seconds := 600;
    when 'individual_posts' then v_limit := 3; v_window_seconds := 600;
    else return new;
  end case;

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

  if v_reason is null and length(btrim(v_content)) > 0 and public.is_suspicious_social_link(v_content) then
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
    return null;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_social_content_insert() from public, anon, authenticated;

drop trigger if exists guard_social_content_insert on public.group_chat_messages;
create trigger guard_social_content_insert before insert on public.group_chat_messages
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.messages;
create trigger guard_social_content_insert before insert on public.messages
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.stories;
create trigger guard_social_content_insert before insert on public.stories
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.member_statuses;
create trigger guard_social_content_insert before insert on public.member_statuses
for each row execute function public.guard_social_content_insert();

drop trigger if exists guard_social_content_insert on public.individual_posts;
create trigger guard_social_content_insert before insert on public.individual_posts
for each row execute function public.guard_social_content_insert();
