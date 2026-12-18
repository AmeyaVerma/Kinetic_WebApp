-- 0910 — Siddharth 160 (RKS): who may see the per-employee Overview on the Permissions page.
-- A settings list, one row per company and person, seeded with Siddharth, Seema and Rohit by matching their existing user rows
-- (RKS members whose profile name starts with those first names; only RKS, never Kinetic or Fedrex).
-- The screen asks can_see_access_overview(); until this file is applied the function is missing and the screen shows the Overview to Admins only.
-- The Overview itself reads person_grants, which stays Admin-only at the database, so a viewer must also be an Admin to see any data.

create table if not exists public.access_overview_viewers (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_by text,
  added_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
alter table public.access_overview_viewers enable row level security;
revoke all on public.access_overview_viewers from anon;
drop policy if exists "read access_overview_viewers" on public.access_overview_viewers;
create policy "read access_overview_viewers" on public.access_overview_viewers for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin');
drop policy if exists "write access_overview_viewers" on public.access_overview_viewers;
create policy "write access_overview_viewers" on public.access_overview_viewers for all to authenticated
  using (tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin')
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin');

create or replace function public.can_see_access_overview() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.access_overview_viewers v
                  where v.tenant_id = public.auth_tenant_id() and v.user_id = auth.uid())
$$;
revoke all on function public.can_see_access_overview() from public, anon;
grant execute on function public.can_see_access_overview() to authenticated;

-- seed: Siddharth, Seema, Rohit, matched on their existing RKS user rows
insert into public.access_overview_viewers (tenant_id, user_id, added_by)
select m.tenant_id, m.user_id, 'SQL 0910 seed (Siddharth 160)'
  from public.memberships m
  join public.profiles p on p.id = m.user_id
 where public.is_rks_tenant(m.tenant_id)
   and m.role not in ('customer', 'agent')
   and (p.name ilike 'siddharth%' or p.name ilike 'seema%' or p.name ilike '%rohit%')  -- his profile name is 'Capt. Rohit Khurana'
on conflict (tenant_id, user_id) do nothing;
