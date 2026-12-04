# Weshbien2 — Security audit (initial pass)

## Scope and method

- Repository: `frosioaytan99/aytan`
- Audited branch: `security-fixes` (created from `main`, base commit `70c3aeb2f17d4b9e36f23e7c870ef42ab8e9b006`)
- Backend inspected: Supabase project labelled **Site de rencontres** (project ref is intentionally not repeated here).
- Areas: Supabase RLS and grants, private messages and storage, moderation routes, authentication checks, security headers, dependency workflow, and repository secret exposure.
- This is an initial source/configuration audit, not a penetration test against live users or a formal certification.

## Changes in this pull request

### 1. Suspended-account checks in privileged API routes — fixed in branch

The following authenticated API routes used a service-role Supabase client but did not check `account_suspensions` before performing the operation:

- Member actions: `/api/image-moderation`, `/api/assistant`, `/api/forum-moderation`, `/api/moderate`, `/api/couple-request`, `/api/profile-question`, `/api/delete-community-photo`, and `/api/perchance-verification`.
- Staff actions: the AI moderation/settings/archive endpoints, report handling, role management, suspension management, photo-transfer access, photo-moderation bypass, and email controls.

A shared `getAccountStatus` helper now checks the suspension table. A suspended account receives HTTP 403. If the database lookup fails, the route fails closed with HTTP 503 (or denies the admin helper) rather than proceeding. The guest-name bootstrap endpoint and read-only account-status/role-directory lookups were not blocked because they serve account setup or status visibility rather than privileged member actions. The special Perchance transfer-token path remains governed by its existing dedicated approval checks.

### 2. Direct storage access for suspended accounts — fixed in branch

The live Storage policies allowed authenticated users to upload chat attachments and to update/delete some community media without a suspension predicate. The message-row policies already restricted suspended accounts, but direct Storage operations use their own policies and could still create orphaned files or modify existing objects.

A new restrictive Storage policy now denies suspended authenticated users access to the `community-private`, `chat-attachments`, and legacy `community-photos` buckets. Other buckets are unaffected. Server-side service-role moderation workflows are unaffected.

### 3. RLS and SECURITY DEFINER suspension gaps — fixed in branch

- The live `photo_comments` SELECT policy used `USING (true)`, allowing every authenticated member to read comments attached to private photos. The migration replaces it with a visibility check against the actual profile/post photo, `can_view_member`, and account suspension status. The INSERT policy is aligned with the same photo visibility rules.
- Several tables created after the original global suspension migration lacked restrictive suspension guards. The migration adds fail-closed guards to group chat membership/messages, individual posts/comments/likes, member statuses, message reactions, notification preferences, photo/profile views, push subscriptions, and legacy member imports.
- The authenticated SECURITY DEFINER RPCs for group creation, community/group invitations, invite responses, and site-visit recording now check suspension inside the function. This prevents callers from bypassing API-route checks by invoking the RPC directly.

### 4. Tests added

Unit tests cover active, suspended, and failed/throwing suspension lookups. The latest GitHub Actions run on the current code commit completed successfully: ESLint, unit tests, TypeScript check, and `npm audit --audit-level=high` all passed. SQL pgTAP tests are separate and remain unexecuted.

## Findings and follow-up work

| Severity | Finding | Evidence / status |
|---|---|---|
| High | Suspended accounts could call selected service-role API routes | Confirmed in source; corrected in this branch across member and staff service-role routes listed above. Continue checking every API route that uses a service-role client. |
| High | Private-photo comments were readable by every authenticated member | Confirmed live `photo_comments` SELECT policy was `USING (true)`. Branch migration limits reads/inserts to comments on currently visible photos and blocks suspended accounts. Not applied to production. |
| High | Group-chat and other newer social tables missed global suspension restrictions | Confirmed live policies allowed direct group-chat message inserts without a suspension check; several later-created tables also lacked restrictive suspension guards. Branch migration adds guards and hardens authenticated SECURITY DEFINER write RPCs. Not applied to production. |
| High | Suspended accounts could directly access some Storage operations | Confirmed in live Storage RLS policies; restrictive guard added to this branch for private chat, private community, and legacy community media. Migration is **not applied** to production. |
| Medium | Leaked Password Protection is disabled in Supabase Auth | Confirmed by Supabase security advisor. Enable in the Supabase Auth security settings after checking the user impact. Not changed here. |
| Medium | Content Security Policy is report-only | `next.config.js` sends `Content-Security-Policy-Report-Only`, not an enforcing CSP. Its directives also allow broad HTTPS sources and unsafe inline/eval scripts. A nonce-based enforcing policy needs a compatibility pass before activation; not changed in this PR. |
| Medium | Dependency install is not reproducible | No npm lockfile is tracked; CI uses `npm install` and package ranges. Generate and commit a lockfile, then use `npm ci`. |
| Medium | Main branch is not protected | GitHub reports `main` as unprotected. Require PR reviews and passing checks in repository settings. No branch protection settings changed. |
| Medium | Migration and Edge Function source drift between Git and Supabase | The live project contains a migration named `preserve_public_profile_privacy_in_aggregate_rpcs` that was not present in the repository tree inspected. Several migration timestamps also differ. The deployed `moderate` Edge Function is version 2 with JWT verification enabled and an exact service-role authorization check, while the repository's old `functions/moderate.ts` lacked that check. The repository source has now been aligned with the verified deployed implementation in this branch. Reconcile migration history before using a fresh database reset or automated migration replay. |
| Low | Supabase advisor reports SECURITY DEFINER RPCs executable by authenticated users and two public aggregate RPCs executable by anon | Source review found caller identity/role checks on the reviewed RPCs and explicit public-profile filtering on the two public aggregate functions. These warnings are not automatically vulnerabilities, but all functions should receive a per-function review and use a fixed, minimal search_path. |
| Info | Nine sensitive tables have RLS enabled but no client policies | Direct table privileges for anon/authenticated are revoked; this is fail-closed and intentional for server-only tables, not an exposure. |

## Authentication, messages, and secrets

- API routes inspected validate bearer sessions with `auth.getUser`; moderator/admin routes also check the caller's role server-side.
- Live message SELECT policies restrict reads to participants and friendship/block rules. The initial UPDATE inspection found a permissive recipient read-receipt policy and a sender-edit policy; see Correction 1 below for the exact cause and branch-only fix.
- No obvious literal API key/token was found by targeted repository code searches, and no tracked `.env` file was present in the tree inspected. This is **not** proof that secrets were never committed: Git history, Railway environment variables, Supabase Vault, and external provider dashboards were not fully scanned. Do not paste secret values into issues or PR comments; rotate any key known to have been exposed.
- The service-role key is referenced by environment-variable name in server-side code. No `NEXT_PUBLIC_*` service-role variable was found in the inspected paths.

## Verification and deployment boundary

- Branch only: `security-fixes`; `main` has not been modified.
- No production database migration was applied.
- No Railway deployment was triggered.
- Latest GitHub Actions run for this branch passed ESLint, unit tests, TypeScript, and dependency audit; SQL pgTAP remains unexecuted.
- Railway deployment state: no new deployment confirmed; the existing production deployment was not changed by this audit.

## Next audit pass

1. Review every API route that creates a service-role client, including report handling, profile/photo deletion, suspensions, role management, Perchance verification, and push delivery.
2. Continue reviewing every RLS policy and SQL grant for all exposed tables and Storage buckets, including legacy/public media; this pass corrected the confirmed photo-comment, group-chat, and later-created-table gaps.
3. Inspect every Edge Function and all SECURITY DEFINER functions, with special attention to fixed search_path, authorization, and data returned. The deployed `moderate` function was inspected and its repository source aligned; no Edge Function was deployed.
4. Reconcile repository migrations with the live Supabase migration history.
5. Generate a dependency lockfile and run CI; review Dependabot/code-scanning/secret-scanning status and Railway/Supabase secret configuration without disclosing values.
6. Design and test a nonce-based enforcing CSP before replacing report-only mode.


## Correction 1 — private-message immutability

### Confirmed vulnerability (read-only production inspection)

The live `public.messages` table had two permissive UPDATE policies. PostgreSQL combines permissive policies with OR, and the recipient policy was not limited to a column. The inspection identified:

- `messages_recipient_mark_read`: permissive for the recipient, but allowed UPDATE of every column that SQL privileges exposed.
- `messages_sender_edit_own`: permissive for the sender, also allowing unrestricted UPDATE columns.
- `messages_update_guard`, `account_not_suspended`, `account_not_suspended_global`, and `registered_users_only_update` were RESTRICTIVE policies in the inspected live state. They constrained eligible rows but did not independently grant UPDATE.

The SQL grants independently confirmed column-level UPDATE privileges:
- `authenticated`: `body`, `is_read`, and `updated_at`.
- `anon`: UPDATE on every column of `messages`.

This combination explains why a recipient could alter message content and why a sender could potentially rewrite a sent message.

### Branch-only correction

Migration `20261204213000_harden_private_message_immutability.sql`:

- Removes `messages_sender_edit_own` and replaces `messages_recipient_mark_read` with a recipient-only read-receipt policy.
- Recreates the existing suspension and registered-user checks as RESTRICTIVE policies. The new recipient policy preserves the active-account, not-blocked, and non-anonymous constraints from the former UPDATE guard.
- Revokes table-level and column-level UPDATE from `PUBLIC`, `anon`, and `authenticated`.
- Grants `authenticated` UPDATE on `is_read` only.
- Adds one recipient UPDATE policy requiring the caller to be the recipient and the resulting value to be `is_read = true`.
- Keeps message SELECT, INSERT, and sender DELETE policies unchanged.

No message rows are updated or deleted by the migration. It only changes grants and policies.

### SECURITY DEFINER review

The live `messages` table has two AFTER INSERT trigger functions:
- `private.notify_message()`: inserts a notification.
- `public.send_weshbien_message_push()`: sends the push notification.

Neither trigger function is an UPDATE endpoint; neither is callable directly by `authenticated`. The trigger review found no SECURITY DEFINER function that exposes a direct authenticated message-content update path. `public.filter_disabled_notifications()` references the notification preference field `messages`, not the private-message table, and is not an update bypass.

### Automated regression tests

Added `supabase/tests/messages_immutability_test.sql` with 15 pgTAP assertions covering:
- the retained `is_read` grant and revoked content/metadata grants;
- revoked `anon` update grants;
- recipient read marking and persistence;
- recipient content editing and un-reading denied;
- sender content editing and read-state manipulation denied;
- unrelated user read-state update denied;
- unchanged original message body;
- no authenticated-executable SECURITY DEFINER function matching a direct message-table write.

The SQL tests are committed but have **not yet been executed against an isolated PostgreSQL/Supabase test database**. A separate Node test now verifies that the conversation UI no longer offers or submits message edits while preserving the `is_read` update. The database fix is prepared, not yet proven by a passing runtime test, and has not been applied to the live Supabase project.

### Residual risks / validation before merge

- Verify the existing frontend read-receipt request updates only `is_read`; any request that also sends `updated_at` must be adjusted because that column is intentionally immutable to client roles.
- Run `supabase test db` against a clean local or disposable Supabase database after reconciling the known migration-history drift.
- Review CI output before marking this PR ready.


## Correction 2 — remove post-send editing from the conversation UI

The conversation page previously exposed an “Modifier” action to the sender and submitted:
`UPDATE public.messages SET body = ..., updated_at = ...`.
That UI path contradicted the desired immutable-message rule even though the database migration will reject it after deployment.

Branch-only change in `nextjs/src/pages/conversation.tsx`:
- Removed the edit state, editor UI, edit action, and `saveMessageEdit` request.
- Preserved the recipient read-receipt request, which updates only `is_read`.
- Kept sending, reading, reactions, replies, forwarding, reporting, and the sender's existing delete-for-everyone action unchanged.

Added `nextjs/src/lib/messageImmutabilityUi.test.cjs` with two static regression assertions: no post-send edit path remains, and the read-receipt update remains.

## Correction 3 — harden application SECURITY DEFINER search paths

Read-only review of the production function catalog found application-owned `public` and `private` SECURITY DEFINER functions using `search_path=public`, `public, pg_temp`, or `pg_catalog, public`. The branch migration now sets their search_path to empty and qualifies the affected `can_view_member` calls. Trigger-only functions remain non-callable by client roles.

The Supabase security advisor still reports 15 SECURITY DEFINER functions executable by `authenticated` and two public aggregate RPCs executable by `anon`. These are not automatically vulnerabilities:
- Authenticated RPCs reviewed here check the caller identity, role, membership, or target visibility before returning data or performing a write.
- `get_public_friend_count` and `get_public_friendship_activity` are intentionally public and filter out private profiles; the migration documents this contract.
- The new `supabase/tests/security_definer_hardening_test.sql` contains five pgTAP assertions for fixed search paths and those public privacy filters.

These SQL tests have not yet been executed on an isolated database.

## Correction 4 — close a Storage policy gap in the branch migration

Reviewing the proposed suspension guard found that its `WITH CHECK` clause initially omitted the legacy `community-photos` bucket. This would have left a suspended-account write path for that bucket. The branch migration was corrected so both `USING` and `WITH CHECK` cover all three buckets: `community-private`, `chat-attachments`, and `community-photos`.

## Migration history drift — rollout blocker

A fresh read-only Supabase migration listing reports 66 applied production migrations, from `20261114201935_aytan_schema` through `20261129154840_preserve_public_profile_privacy_in_aggregate_rpcs`. The repository does not contain the corresponding historical files under `supabase/migrations`; the last two production migration paths checked are absent from the branch. The legacy `sql/schema.sql` and `sql/rls_policies.sql` are not a complete replacement for that history.

Added `supabase/MIGRATION_RECONCILIATION.md` with the exact issue and safe recovery sequence. No development branch existed in Supabase; none was created because branch compute may incur a charge and the user has a zero-budget constraint. Do not replay or apply these migrations until history is reconciled.

## Remaining work that cannot safely be completed in this branch alone

- **Leaked Password Protection:** Supabase Auth reports it disabled. Enabling it is a project Auth setting, not a SQL migration; it has not been changed in production.
- **CSP:** `nextjs/next.config.js` remains in Report-Only mode. The Pages Router includes an inline JSON-LD script and static pages; moving directly to nonce enforcement without reviewing every page, script, embed, and cache path could break rendering. Keep report-only until a full compatibility pass is done.
- **Dependency lockfile:** `nextjs/package-lock.json` is absent. A correct lockfile must be generated with npm against the exact dependency tree; it was not fabricated.
- **GitHub main protection:** the repository reported `main` unprotected in the earlier inspection. No branch protection setting was changed.
- **SQL test execution:** no Supabase development branch or isolated local database is available in this session. pgTAP files are prepared but remain unexecuted.

