-- 0795 (#36): Admin workbook library. Workbook > Sheets > rows, as in Excel.
--   admin_workbooks       one per uploaded workbook: name, folder, tags, the file it came from, a version that goes up on each re-upload.
--   admin_workbook_sheets one per sheet, in the workbook's sheet order: name, header (columns, a json array of text).
--   admin_workbook_rows   one per row, in the sheet's row order (pos): cells (json array of text) and the Excel outline level, so grouped rows stay together.
-- Private to Admin: only an Admin of the same company reads or changes any of it (RLS). Staff, customers and agents see nothing.
-- No sample data. Safe to run twice.

create table if not exists public.admin_workbooks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  name text not null check (length(btrim(name)) > 0),
  folder text,
  tags text[] not null default '{}',
  file_name text,
  version int not null default 1,
  created_by uuid default auth.uid(),
  updated_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists admin_workbooks_tenant_idx on public.admin_workbooks (tenant_id, folder, name);

create table if not exists public.admin_workbook_sheets (
  id uuid primary key default gen_random_uuid(),
  workbook_id uuid not null references public.admin_workbooks(id) on delete cascade,
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  position int not null default 0,
  name text not null,
  columns jsonb not null default '[]'::jsonb check (jsonb_typeof(columns) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists admin_workbook_sheets_wb_idx on public.admin_workbook_sheets (workbook_id, position);

create table if not exists public.admin_workbook_rows (
  id uuid primary key default gen_random_uuid(),
  sheet_id uuid not null references public.admin_workbook_sheets(id) on delete cascade,
  workbook_id uuid not null references public.admin_workbooks(id) on delete cascade,
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  pos double precision not null,
  level smallint not null default 0 check (level between 0 and 7),
  cells jsonb not null default '[]'::jsonb check (jsonb_typeof(cells) = 'array'),
  updated_at timestamptz not null default now()
);
create index if not exists admin_workbook_rows_sheet_idx on public.admin_workbook_rows (sheet_id, pos);
create index if not exists admin_workbook_rows_tenant_idx on public.admin_workbook_rows (tenant_id);

-- The row's workbook and company always match its sheet's, whatever the browser sends.
create or replace function public.admin_workbook_child_fill() returns trigger
language plpgsql security invoker set search_path to 'public' as $$
begin
  if tg_table_name = 'admin_workbook_sheets' then
    select w.tenant_id into new.tenant_id from public.admin_workbooks w where w.id = new.workbook_id;
  else
    select s.workbook_id, s.tenant_id into new.workbook_id, new.tenant_id from public.admin_workbook_sheets s where s.id = new.sheet_id;
  end if;
  if new.tenant_id is null then raise exception 'That workbook does not exist.' using errcode = 'foreign_key_violation'; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists admin_workbook_sheets_fill on public.admin_workbook_sheets;
create trigger admin_workbook_sheets_fill before insert or update on public.admin_workbook_sheets for each row execute function public.admin_workbook_child_fill();
drop trigger if exists admin_workbook_rows_fill on public.admin_workbook_rows;
create trigger admin_workbook_rows_fill before insert or update on public.admin_workbook_rows for each row execute function public.admin_workbook_child_fill();

alter table public.admin_workbooks enable row level security;
alter table public.admin_workbook_sheets enable row level security;
alter table public.admin_workbook_rows enable row level security;

drop policy if exists admin_workbooks_admin on public.admin_workbooks;
create policy admin_workbooks_admin on public.admin_workbooks for all to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_admin())
  with check (tenant_id = public.auth_tenant_id() and public.is_admin());
drop policy if exists admin_workbook_sheets_admin on public.admin_workbook_sheets;
create policy admin_workbook_sheets_admin on public.admin_workbook_sheets for all to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_admin())
  with check (tenant_id = public.auth_tenant_id() and public.is_admin());
drop policy if exists admin_workbook_rows_admin on public.admin_workbook_rows;
create policy admin_workbook_rows_admin on public.admin_workbook_rows for all to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_admin())
  with check (tenant_id = public.auth_tenant_id() and public.is_admin());

revoke all on public.admin_workbooks, public.admin_workbook_sheets, public.admin_workbook_rows from anon;
grant select, insert, update, delete on public.admin_workbooks, public.admin_workbook_sheets, public.admin_workbook_rows to authenticated;
