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
