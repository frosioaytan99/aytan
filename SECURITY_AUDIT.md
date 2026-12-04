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

Unit tests cover active, suspended, and failed/throwing suspension lookups. The existing GitHub Actions workflow runs lint, unit tests, TypeScript checks, and `npm audit --audit-level=high`. Results remain pending until GitHub runs the workflow for this pull request.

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
- Live message policies restrict reads to sender/recipient, enforce accepted friendship, prevent messaging across blocks, and restrict updates/deletes by participant role. No direct message-read bypass was confirmed in the inspected policies.
- No obvious literal API key/token was found by targeted repository code searches, and no tracked `.env` file was present in the tree inspected. This is **not** proof that secrets were never committed: Git history, Railway environment variables, Supabase Vault, and external provider dashboards were not fully scanned. Do not paste secret values into issues or PR comments; rotate any key known to have been exposed.
- The service-role key is referenced by environment-variable name in server-side code. No `NEXT_PUBLIC_*` service-role variable was found in the inspected paths.

## Verification and deployment boundary

- Branch only: `security-fixes`; `main` has not been modified.
- No production database migration was applied.
- No Railway deployment was triggered.
- Automated CI results must be checked on the PR before merge.
- Railway deployment state: no new deployment confirmed; the existing production deployment was not changed by this audit.

## Next audit pass

1. Review every API route that creates a service-role client, including report handling, profile/photo deletion, suspensions, role management, Perchance verification, and push delivery.
2. Continue reviewing every RLS policy and SQL grant for all exposed tables and Storage buckets, including legacy/public media; this pass corrected the confirmed photo-comment, group-chat, and later-created-table gaps.
3. Inspect every Edge Function and all SECURITY DEFINER functions, with special attention to fixed search_path, authorization, and data returned. The deployed `moderate` function was inspected and its repository source aligned; no Edge Function was deployed.
4. Reconcile repository migrations with the live Supabase migration history.
5. Generate a dependency lockfile and run CI; review Dependabot/code-scanning/secret-scanning status and Railway/Supabase secret configuration without disclosing values.
6. Design and test a nonce-based enforcing CSP before replacing report-only mode.
