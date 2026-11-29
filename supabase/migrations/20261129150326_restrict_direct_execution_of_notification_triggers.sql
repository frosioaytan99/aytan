-- These functions are invoked only by database triggers, not by direct client RPC.
-- Trigger execution remains intact; direct execution is restricted to service_role.
REVOKE EXECUTE ON FUNCTION public.notify_followers_of_new_forum_topic() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_followers_of_new_gallery_photos() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_followers_of_new_post() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_followers_of_new_question() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_profile_like() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.notify_followers_of_new_forum_topic() TO service_role;
GRANT EXECUTE ON FUNCTION public.notify_followers_of_new_gallery_photos() TO service_role;
GRANT EXECUTE ON FUNCTION public.notify_followers_of_new_post() TO service_role;
GRANT EXECUTE ON FUNCTION public.notify_followers_of_new_question() TO service_role;
GRANT EXECUTE ON FUNCTION public.notify_profile_like() TO service_role;
