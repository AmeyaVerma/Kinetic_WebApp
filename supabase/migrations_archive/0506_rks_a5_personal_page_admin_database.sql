-- 0506 (RKS 10 Dec spec, A5): personal page and Admin database page.
-- rks_personal: one row per person, their notes and saved links. Only that person and an Admin of the same company can read or change it.
-- rks_sheets: a generic table (columns + rows kept as json). scope 'personal' = the person's own table (the person and an Admin of the company);
-- scope 'admin_db' = an Admin database (an Admin's own: nobody else sees it, not even another Admin). Imported from Excel in the browser.
create table if not exists public.rks_personal (
  user_id uuid primary key, tenant_id uuid not null references public.tenants(id),
  notes text not null default '', links jsonb not null default '[]'::jsonb, updated_at timestamptz not null default now()
);
create table if not exists public.rks_sheets (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), owner_id uuid not null,
  scope text not null check (scope in ('personal', 'admin_db')), name text not null,
  columns jsonb not null default '[]'::jsonb, rows jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists rks_sheets_owner_idx on public.rks_sheets (tenant_id, owner_id, scope);
alter table public.rks_personal enable row level security;
alter table public.rks_sheets enable row level security;
drop policy if exists rks_personal_rw on public.rks_personal;
create policy rks_personal_rw on public.rks_personal for all to authenticated
  using (tenant_id = public.auth_tenant_id() and (user_id = auth.uid() or public.is_admin()))
  with check (tenant_id = public.auth_tenant_id() and (user_id = auth.uid() or public.is_admin()));
drop policy if exists rks_sheets_rw on public.rks_sheets;
create policy rks_sheets_rw on public.rks_sheets for all to authenticated
  using (tenant_id = public.auth_tenant_id() and ((scope = 'personal' and (owner_id = auth.uid() or public.is_admin())) or (scope = 'admin_db' and owner_id = auth.uid() and public.is_admin())))
  with check (tenant_id = public.auth_tenant_id() and ((scope = 'personal' and (owner_id = auth.uid() or public.is_admin())) or (scope = 'admin_db' and owner_id = auth.uid() and public.is_admin())));
grant select, insert, update, delete on public.rks_personal, public.rks_sheets to authenticated;
