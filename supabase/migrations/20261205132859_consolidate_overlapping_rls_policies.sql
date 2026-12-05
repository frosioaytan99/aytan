-- Consolidate equivalent/overlapping permissive policies without changing
-- the access paths they provide. This removes duplicate policy evaluation.
DROP POLICY IF EXISTS "authors delete individual posts" ON public.individual_posts;
DROP POLICY IF EXISTS "staff delete individual posts" ON public.individual_posts;
CREATE POLICY "authors or staff delete individual posts"
ON public.individual_posts FOR DELETE TO authenticated
USING (
  author_id = (SELECT auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = (SELECT auth.uid())
      AND r.role = ANY (ARRAY['admin'::text, 'moderator'::text])
  )
);

DROP POLICY IF EXISTS "individual posts visible to signed-in members" ON public.individual_posts;
DROP POLICY IF EXISTS "staff read individual posts for moderation" ON public.individual_posts;
CREATE POLICY "members or staff read individual posts"
ON public.individual_posts FOR SELECT TO authenticated
USING (
  (
    NOT public.is_user_suspended((SELECT auth.uid()))
    AND NOT public.is_user_suspended(author_id)
    AND public.can_view_member(author_id)
  )
  OR EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = (SELECT auth.uid())
      AND r.role = ANY (ARRAY['admin'::text, 'moderator'::text])
  )
);

-- The two owner INSERT policies and the two owner UPDATE policies were
-- logically identical. Keep one copy of each.
DROP POLICY IF EXISTS profiles_self_insert ON public.profiles;
DROP POLICY IF EXISTS profiles_self_select ON public.profiles;
DROP POLICY IF EXISTS profiles_self_update ON public.profiles;

-- Admin and member profile reads are intentionally separate access paths;
-- combine them into one equivalent predicate.
DROP POLICY IF EXISTS profiles_admin_read ON public.profiles;
DROP POLICY IF EXISTS profiles_members_read ON public.profiles;
CREATE POLICY profiles_visible_to_members_or_admins
ON public.profiles FOR SELECT TO authenticated
USING (
  id = (SELECT auth.uid())
  OR public.can_view_member(id)
  OR EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = (SELECT auth.uid())
      AND r.role = 'admin'::text
  )
);

-- Report owners and moderation staff retain their respective read access.
DROP POLICY IF EXISTS reports_owner_read ON public.reports;
DROP POLICY IF EXISTS reports_staff_read ON public.reports;
CREATE POLICY reports_visible_to_owner_or_staff
ON public.reports FOR SELECT TO authenticated
USING (
  NOT public.is_user_suspended((SELECT auth.uid()))
  AND (
    reporter_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.user_roles r
      WHERE r.user_id = (SELECT auth.uid())
        AND r.role = ANY (ARRAY['admin'::text, 'moderator'::text])
    )
  )
);
