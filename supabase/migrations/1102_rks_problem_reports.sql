-- RKS final A (Settings decision "Report a problem"): a button in the profile menu logs the page, a note and a screenshot for Ameya.
-- Reports are kept per company. Anyone signed in to the company can file one; only that company's Admins read them
-- (Settings > Problem reports) and mark them done. Screenshots sit in a private bucket under <company id>/<user id>/.
-- Safe to run again.

create table if not exists public.problem_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  page text not null default '',
  note text not null default '',
  screenshot_path text,
  browser text,
  status text not null default 'open' check (status in ('open', 'done')),
  done_at timestamptz,
  done_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists problem_reports_tenant_idx on public.problem_reports (tenant_id, created_at desc);

alter table public.problem_reports enable row level security;

drop policy if exists "problem reports insert own" on public.problem_reports;
create policy "problem reports insert own" on public.problem_reports for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = problem_reports.tenant_id)
  );

drop policy if exists "problem reports admin read" on public.problem_reports;
create policy "problem reports admin read" on public.problem_reports for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_admin());

drop policy if exists "problem reports admin update" on public.problem_reports;
create policy "problem reports admin update" on public.problem_reports for update to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_admin())
  with check (tenant_id = public.auth_tenant_id() and public.is_admin());
-- no delete rule on purpose

grant select, insert, update on public.problem_reports to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('problem-reports', 'problem-reports', false, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types, public = false;

-- path is <company id>/<user id>/<time>.png
drop policy if exists "problem-reports insert own" on storage.objects;
create policy "problem-reports insert own" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'problem-reports'
    and (storage.foldername(name))[2] = auth.uid()::text
    and exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id::text = (storage.foldername(name))[1])
  );

drop policy if exists "problem-reports admin read" on storage.objects;
create policy "problem-reports admin read" on storage.objects for select to authenticated
  using (bucket_id = 'problem-reports' and (storage.foldername(name))[1] = public.auth_tenant_id()::text and public.is_admin());
