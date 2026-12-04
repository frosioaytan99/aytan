-- Ensure suspended members cannot use private media storage directly.
-- Server-side moderation routes use service_role and remain unaffected.

DROP POLICY IF EXISTS member_media_suspension_guard ON storage.objects;
CREATE POLICY private_media_suspension_guard
ON storage.objects
AS RESTRICTIVE
FOR ALL
TO authenticated
USING (
  bucket_id NOT IN ('community-private', 'chat-attachments', 'community-photos')
  OR NOT public.is_user_suspended((SELECT auth.uid()))
)
WITH CHECK (
  bucket_id NOT IN ('community-private', 'chat-attachments', 'community-photos')
  OR NOT public.is_user_suspended((SELECT auth.uid()))
);


-- Photo comments must follow the visibility of the underlying photo.
-- The former SELECT policy used USING (true), exposing comments on private photos
-- to every authenticated member. Also block suspended users from all operations.
DROP POLICY IF EXISTS "Photo comments are readable" ON public.photo_comments;
DROP POLICY IF EXISTS "Members can read comments on visible photos" ON public.photo_comments;
CREATE POLICY "Members can read comments on visible photos"
ON public.photo_comments
FOR SELECT
TO authenticated
USING (
  public.can_view_member(owner_id)
  AND NOT public.is_user_suspended((SELECT auth.uid()))
  AND (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = photo_comments.owner_id
        AND (
          photo_comments.photo_url = ANY(COALESCE(p.gallery_urls, ARRAY[]::text[]))
          OR p.avatar_url = photo_comments.photo_url
        )
    )
    OR EXISTS (
      SELECT 1 FROM public.posts p
      WHERE p.author_id = photo_comments.owner_id
        AND (
          p.image_url = photo_comments.photo_url
          OR photo_comments.photo_url = ANY(COALESCE(p.image_urls, ARRAY[]::text[]))
        )
    )
  )
);

DROP POLICY IF EXISTS "Members can comment on visible photos" ON public.photo_comments;
CREATE POLICY "Members can comment on visible photos"
ON public.photo_comments
FOR INSERT
TO authenticated
WITH CHECK (
  author_id = (SELECT auth.uid())
  AND public.can_view_member(owner_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = photo_comments.owner_id
        AND (
          photo_comments.photo_url = ANY(COALESCE(p.gallery_urls, ARRAY[]::text[]))
          OR p.avatar_url = photo_comments.photo_url
        )
    )
    OR EXISTS (
      SELECT 1 FROM public.posts p
      WHERE p.author_id = photo_comments.owner_id
        AND (
          p.image_url = photo_comments.photo_url
          OR photo_comments.photo_url = ANY(COALESCE(p.image_urls, ARRAY[]::text[]))
        )
    )
  )
);

DROP POLICY IF EXISTS photo_comments_active_accounts_only ON public.photo_comments;
CREATE POLICY photo_comments_active_accounts_only
ON public.photo_comments
AS RESTRICTIVE
FOR ALL
TO authenticated
USING (NOT public.is_user_suspended((SELECT auth.uid())))
WITH CHECK (NOT public.is_user_suspended((SELECT auth.uid())));


-- Several later-created social tables were added after the original global
-- suspended-account migration. Apply the same fail-closed restriction to them.
DO $migration$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'group_chat_members',
    'group_chat_messages',
    'individual_post_comments',
    'individual_post_likes',
    'individual_posts',
    'legacy_member_imports',
    'member_statuses',
    'message_reactions',
    'notification_preferences',
    'photo_views',
    'profile_views',
    'push_subscriptions'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS suspended_accounts_blocked ON public.%I', table_name);
    EXECUTE format(
      'CREATE POLICY suspended_accounts_blocked ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.is_user_suspended((SELECT auth.uid()))) WITH CHECK (NOT public.is_user_suspended((SELECT auth.uid())))',
      table_name
    );
  END LOOP;
END
$migration$;

-- SECURITY DEFINER RPCs remain callable by authenticated members, so enforce
-- suspension inside the functions as well as in table RLS policies.
CREATE OR REPLACE FUNCTION public.create_group_chat(p_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
declare v_id uuid;
begin
  if auth.uid() is null or public.is_user_suspended(auth.uid()) then
    raise exception 'Compte suspendu ou session invalide.';
  end if;
  if char_length(trim(p_name)) not between 2 and 80 then
    raise exception 'Nom de groupe invalide.';
  end if;
  insert into public.group_chats(name, created_by) values (trim(p_name), auth.uid()) returning id into v_id;
  insert into public.group_chat_members(group_id, user_id, role) values (v_id, auth.uid(), 'admin');
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.invite_community_member(p_community_id uuid, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
begin
  if auth.uid() is null or public.is_user_suspended(auth.uid()) then
    raise exception 'Compte suspendu ou session invalide.';
  end if;
  if not exists (select 1 from public.communities c where c.id = p_community_id and c.created_by = auth.uid())
     and not exists (select 1 from public.community_members m where m.community_id = p_community_id and m.user_id = auth.uid() and m.role in ('admin','owner','moderator')) then
    raise exception 'Tu ne peux pas inviter dans cette communauté.';
  end if;
  if not exists (select 1 from public.communities where id = p_community_id and is_private = true) then
    raise exception 'Les invitations sont réservées aux communautés privées.';
  end if;
  insert into public.community_invites(community_id, invited_user_id, invited_by, status)
  values (p_community_id, p_user_id, auth.uid(), 'pending')
  on conflict (community_id, invited_user_id) do update
    set invited_by = excluded.invited_by, status = 'pending', created_at = now();
end;
$function$;

CREATE OR REPLACE FUNCTION public.invite_group_chat_member(p_group_id uuid, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
begin
  if auth.uid() is null or public.is_user_suspended(auth.uid()) then
    raise exception 'Compte suspendu ou session invalide.';
  end if;
  if not exists (select 1 from public.group_chat_members where group_id = p_group_id and user_id = auth.uid() and role = 'admin') then
    raise exception 'Seuls les administrateurs du groupe peuvent inviter.';
  end if;
  if p_user_id = auth.uid() then raise exception 'Tu es déjà dans ce groupe.'; end if;
  insert into public.group_chat_members(group_id, user_id, role) values (p_group_id, p_user_id, 'member') on conflict do nothing;
end;
$function$;

CREATE OR REPLACE FUNCTION public.respond_community_invite(p_invite_id uuid, p_accept boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
declare v_community uuid;
begin
  if auth.uid() is null or public.is_user_suspended(auth.uid()) then
    raise exception 'Compte suspendu ou session invalide.';
  end if;
  select community_id into v_community from public.community_invites
  where id = p_invite_id and invited_user_id = auth.uid() and status = 'pending' for update;
  if v_community is null then raise exception 'Invitation introuvable ou déjà traitée.'; end if;
  update public.community_invites set status = case when p_accept then 'accepted' else 'declined' end where id = p_invite_id;
  if p_accept then
    insert into public.community_members(community_id, user_id, role) values (v_community, auth.uid(), 'member') on conflict do nothing;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_site_visit()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
begin
  if auth.uid() is null or (auth.jwt() ->> 'is_anonymous') = 'true' or public.is_user_suspended(auth.uid()) then
    return false;
  end if;
  insert into public.site_visits(user_id) values (auth.uid()) on conflict (user_id, visit_day) do nothing;
  return true;
end;
$function$;


-- Harden application-owned SECURITY DEFINER functions against search_path
-- shadowing. All object references in these functions are schema-qualified.
ALTER FUNCTION public.can_view_member(uuid) SET search_path = '';
ALTER FUNCTION public.get_site_stats() SET search_path = '';
ALTER FUNCTION public.is_community_member(uuid) SET search_path = '';
ALTER FUNCTION public.is_user_suspended(uuid) SET search_path = '';

CREATE OR REPLACE FUNCTION public.get_photo_view_count(target_photo_url text, target_owner uuid)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
begin
  if auth.uid() is null or not public.can_view_member(target_owner) then
    return 0;
  end if;
  return (
    select count(*)
    from public.photo_views
    where photo_url = target_photo_url
      and owner_id = target_owner
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_profile_view_count(target_profile uuid)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
begin
  if auth.uid() is null or not public.can_view_member(target_profile) then
    return 0;
  end if;
  return (
    select count(*)
    from public.profile_views
    where profile_id = target_profile
  );
end;
$function$;

-- Trigger-only functions have no direct client EXECUTE grants. Their bodies use
-- schema-qualified table references, so pg_catalog-only resolution is sufficient.
ALTER FUNCTION public.notify_followers_of_new_forum_topic() SET search_path = '';
ALTER FUNCTION public.notify_followers_of_new_gallery_photos() SET search_path = '';
ALTER FUNCTION public.notify_followers_of_new_post() SET search_path = '';
ALTER FUNCTION public.notify_followers_of_new_question() SET search_path = '';
ALTER FUNCTION public.notify_profile_like() SET search_path = '';
ALTER FUNCTION public.notify_moderation_staff_on_ai_flag() SET search_path = '';
ALTER FUNCTION public.notify_moderation_staff_on_report() SET search_path = '';

ALTER FUNCTION private.notify_forum_reply() SET search_path = '';
ALTER FUNCTION private.notify_friend_accepted() SET search_path = '';
ALTER FUNCTION private.notify_friend_request() SET search_path = '';
ALTER FUNCTION private.notify_message() SET search_path = '';
ALTER FUNCTION private.notify_post_comment() SET search_path = '';
ALTER FUNCTION private.notify_post_like() SET search_path = '';

-- These two SECURITY DEFINER RPCs are intentionally public: they return only
-- aggregate counts for public profiles and recent accepted links between public
-- profiles. Their definitions explicitly filter out private profiles and blocks.
COMMENT ON FUNCTION public.get_public_friend_count(uuid) IS
  'Intentionally public aggregate: returns a friend count only for non-private profiles.';
COMMENT ON FUNCTION public.get_public_friendship_activity() IS
  'Intentionally public activity feed: returns accepted friendships only when both profiles are public and neither direction is blocked.';
