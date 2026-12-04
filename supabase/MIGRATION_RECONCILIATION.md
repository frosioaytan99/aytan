# Supabase migration reconciliation

## Production state observed (read-only)

The connected Supabase project reports **66 applied migrations**. Its migration history begins at `20261114201935_aytan_schema` and currently ends at `20261129154840_preserve_public_profile_privacy_in_aggregate_rpcs`.

The repository does not contain the corresponding historical migration files under `supabase/migrations`. In particular, the following production migrations were confirmed in Supabase history but could not be found at the matching paths in the `security-fixes` branch:

- `20261129154812_harden_security_definer_function_access`
- `20261129154840_preserve_public_profile_privacy_in_aggregate_rpcs`

The repository still contains older bootstrap SQL in `sql/schema.sql` and `sql/rls_policies.sql`; these files are not a substitute for the complete production migration history.

## Why this blocks a safe replay

Do not run `supabase db reset`, replay the branch migrations against a clean database, or apply a guessed baseline while this history is missing. Doing so could recreate an incomplete schema or produce migration-order conflicts.

No production data or schema was changed during this inspection. No Supabase development branch exists in the project at this time. Creating one may incur additional compute charges, so it was not created.

## Required reconciliation before SQL test execution or production rollout

1. Obtain the complete historical migration files from the original source or a trusted database backup.
2. Compare their contents and checksums with the 66 versions reported by Supabase.
3. Reconstruct the local migration history without changing production schema or data.
4. Create a disposable development database/branch only after confirming its cost is zero or explicitly approved.
5. Apply the pending branch migrations there and run the pgTAP suite.
6. Review the resulting schema diff and Supabase security issues before any production change.

## Branch-only migrations prepared

- `20261204210000_harden_private_media_suspension_access.sql`
- `20261204213000_harden_private_message_immutability.sql`

These files are proposals in Git only. They have not been applied to Supabase production.
