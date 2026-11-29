-- Restrict privileged application tables to trusted server-side access.
-- Age, minor/adult, 18+ and Perchance rules are intentionally untouched.

-- Remove broad policies: permissive RLS policies are OR-ed together, so a
-- generic "not suspended" ALL policy can accidentally authorize every action.
drop policy if exists user_roles_self_read on public.user_roles;
drop policy if exists reports_owner_read on public.reports;
drop policy if exists reports_owner_insert on public.reports;
drop policy if exists reports_staff_read on public.reports;
drop policy if exists reports_staff_update on public.reports;
drop policy if exists notifications_owner_select on public.notifications;
drop policy if exists notifications_owner_update on public.notifications;
drop policy if exists notifications_owner_delete on public.notifications;

drop policy if exists registered_users_only_insert on public.user_roles;
drop policy if exists registered_users_only_update on public.user_roles;
drop policy if exists registered_users_only_delete on public.user_roles;
drop policy if exists account_not_suspended_global on public.user_roles;

drop policy if exists registered_users_only_insert on public.account_suspensions;
drop policy if exists registered_users_only_update on public.account_suspensions;
drop policy if exists registered_users_only_delete on public.account_suspensions;
drop policy if exists account_not_suspended_global on public.account_suspensions;
drop policy if exists account_suspensions_admin_read on public.account_suspensions;
drop policy if exists account_suspensions_admin_insert on public.account_suspensions;
drop policy if exists account_suspensions_admin_delete on public.account_suspensions;

drop policy if exists registered_users_only_insert on public.ai_moderation_settings;
drop policy if exists registered_users_only_update on public.ai_moderation_settings;
drop policy if exists registered_users_only_delete on public.ai_moderation_settings;

drop policy if exists registered_users_only_insert on public.ai_moderation_logs;
drop policy if exists registered_users_only_update on public.ai_moderation_logs;
drop policy if exists registered_users_only_delete on public.ai_moderation_logs;

drop policy if exists registered_users_only_insert on public.moderation_logs;
drop policy if exists registered_users_only_update on public.moderation_logs;
drop policy if exists registered_users_only_delete on public.moderation_logs;
drop policy if exists account_not_suspended_global on public.moderation_logs;

drop policy if exists registered_users_only_insert on public.reports;
drop policy if exists registered_users_only_update on public.reports;
drop policy if exists registered_users_only_delete on public.reports;
drop policy if exists account_not_suspended_global on public.reports;

drop policy if exists registered_users_only_insert on public.notifications;
drop policy if exists registered_users_only_update on public.notifications;
drop policy if exists registered_users_only_delete on public.notifications;
drop policy if exists account_not_suspended on public.notifications;
drop policy if exists account_not_suspended_global on public.notifications;

-- Rebuild the remaining client-facing policies with explicit ownership/staff
-- authorization and a suspension check. Server routes use service_role.
drop policy if exists user_roles_self_read on public.user_roles;
create policy user_roles_self_read
  on public.user_roles for select to authenticated
  using (user_id = (select auth.uid())
    and not public.is_user_suspended((select auth.uid())));

create policy reports_owner_read
  on public.reports for select to authenticated
  using (reporter_id = (select auth.uid())
    and not public.is_user_suspended((select auth.uid())));

create policy reports_owner_insert
  on public.reports for insert to authenticated
  with check (reporter_id = (select auth.uid())
    and status = 'pending'
    and not public.is_user_suspended((select auth.uid())));

create policy reports_staff_read
  on public.reports for select to authenticated
  using (
    not public.is_user_suspended((select auth.uid()))
    and exists (
      select 1 from public.user_roles r
      where r.user_id = (select auth.uid())
        and r.role in ('admin', 'moderator')
    )
  );

create policy reports_staff_update
  on public.reports for update to authenticated
  using (
    not public.is_user_suspended((select auth.uid()))
    and exists (
      select 1 from public.user_roles r
      where r.user_id = (select auth.uid())
        and r.role in ('admin', 'moderator')
    )
  )
  with check (
    not public.is_user_suspended((select auth.uid()))
    and exists (
      select 1 from public.user_roles r
      where r.user_id = (select auth.uid())
        and r.role in ('admin', 'moderator')
    )
  );

create policy notifications_owner_select
  on public.notifications for select to authenticated
  using (user_id = (select auth.uid())
    and not public.is_user_suspended((select auth.uid())));

create policy notifications_owner_update
  on public.notifications for update to authenticated
  using (user_id = (select auth.uid())
    and not public.is_user_suspended((select auth.uid())))
  with check (user_id = (select auth.uid())
    and not public.is_user_suspended((select auth.uid())));

create policy notifications_owner_delete
  on public.notifications for delete to authenticated
  using (user_id = (select auth.uid())
    and not public.is_user_suspended((select auth.uid())));

-- Least-privilege SQL grants. Privileged API routes and triggers use service_role.
revoke all on table public.user_roles from anon, authenticated;
grant select on table public.user_roles to authenticated;

revoke all on table public.account_suspensions from anon, authenticated;

revoke all on table public.ai_moderation_settings from anon, authenticated;
revoke all on table public.ai_moderation_logs from anon, authenticated;
revoke all on table public.moderation_logs from anon, authenticated;

revoke all on table public.reports from anon, authenticated;
grant select, insert, update on table public.reports to authenticated;

revoke all on table public.notifications from anon, authenticated;
grant select, update, delete on table public.notifications to authenticated;
