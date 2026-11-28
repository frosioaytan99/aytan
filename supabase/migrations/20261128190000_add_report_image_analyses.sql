create table if not exists public.report_image_analyses (
  report_id uuid primary key references public.reports(id) on delete cascade,
  status text not null check (status in ('completed','unavailable','failed')),
  visual_description text,
  image_count integer not null default 0,
  analyzed_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.report_image_analyses enable row level security;
revoke all on public.report_image_analyses from public, anon, authenticated;
grant select, insert, update, delete on public.report_image_analyses to service_role;
