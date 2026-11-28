create table if not exists public.perchance_age_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'invited' check (status in ('invited','pending_review','approved','rejected')),
  invited_by uuid references auth.users(id) on delete set null,
  consented_at timestamptz,
  photo_path text,
  reviewer_id uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  reviewer_attested_personal_knowledge boolean not null default false,
  review_basis text,
  photo_deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint perchance_pending_requires_photo check (status <> 'pending_review' or (photo_path is not null and consented_at is not null)),
  constraint perchance_approved_requires_attestation check (status <> 'approved' or (reviewer_id is not null and reviewed_at is not null and reviewer_attested_personal_knowledge = true and length(coalesce(review_basis,'')) >= 30)),
  constraint perchance_reviewed_requires_reviewer check (status not in ('approved','rejected') or (reviewer_id is not null and reviewed_at is not null))
);
create unique index if not exists perchance_one_open_request_per_user
  on public.perchance_age_verifications(user_id)
  where status in ('invited','pending_review');
create index if not exists perchance_verifications_queue_idx
  on public.perchance_age_verifications(status, created_at desc);
alter table public.perchance_age_verifications enable row level security;
revoke all on public.perchance_age_verifications from anon, authenticated;
grant all on public.perchance_age_verifications to service_role;
