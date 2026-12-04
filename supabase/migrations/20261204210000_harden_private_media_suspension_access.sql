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
  bucket_id NOT IN ('community-private', 'chat-attachments')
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
