-- 0572 (RKS redesign, T4 roles DB): tables for per-company roles with See / Edit / Approve, single-person changes, yards, log.
-- NOTHING reads these yet: can(key) keeps using the old ticks until the switch is flipped (0575+). No existing behaviour changes.
begin;

create table public.access_items (
  key text not null,
  company_id uuid not null references public.tenants(id),
  parent_key text,
  label text not null,
  page text,
  kind text not null default 'field' check (kind in ('page','section','field','button')),
  admin_only boolean not null default false,
  money boolean not null default false,
  needs text,
  sort int not null default 0,
  primary key (company_id, key)
);

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.tenants(id),
  name text not null,
  is_admin boolean not null default false,
  sort int not null default 0,
  unique (company_id, name),
  unique (id, company_id)
);

create table public.role_grants (
  role_id uuid not null,
  company_id uuid not null,
  item_key text not null,
  see boolean not null default false,
  edit boolean not null default false,
  approve boolean not null default false,
  asks_admin boolean not null default false,
  primary key (role_id, item_key),
  foreign key (role_id, company_id) references public.roles(id, company_id) on delete cascade,
  foreign key (company_id, item_key) references public.access_items(company_id, key),
  check ((not edit or see) and (not approve or see))
);

create table public.user_roles (
  user_id uuid not null,
  company_id uuid not null references public.tenants(id),
  role_id uuid not null references public.roles(id) on delete cascade,
  primary key (user_id, company_id, role_id)
);

create table public.user_changes (
  user_id uuid not null,
  company_id uuid not null references public.tenants(id),
  item_key text not null,
  see boolean, edit boolean, approve boolean,
  reason text,
  changed_by uuid,
  changed_at timestamptz not null default now(),
  primary key (user_id, company_id, item_key),
  foreign key (company_id, item_key) references public.access_items(company_id, key)
);

create table public.user_yards (
  user_id uuid not null,
  yard text not null,
  primary key (user_id, yard)
);

create table public.access_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  who uuid,
  company_id uuid,
  what text not null,
  subject_user uuid,
  item_key text,
  before jsonb,
  after jsonb
);

-- an admin_only line can never be given to a role
create or replace function public.role_grant_admin_only_guard() returns trigger language plpgsql as $$
begin
  if exists (select 1 from public.access_items i join public.roles r on r.id = new.role_id
              where i.key = new.item_key and i.company_id = new.company_id and i.admin_only and not r.is_admin) then
    raise exception 'Line % is Admin only and cannot be given to a role', new.item_key;
  end if;
  return new;
end $$;
create trigger role_grants_admin_only before insert or update on public.role_grants
  for each row execute function public.role_grant_admin_only_guard();

-- only an Admin of that company writes a person's changes; opening an admin_only line needs a reason
create or replace function public.user_change_guard() returns trigger language plpgsql as $$
begin
  if exists (select 1 from public.access_items i where i.key = new.item_key and i.company_id = new.company_id and i.admin_only)
     and (new.reason is null or btrim(new.reason) = '') then
    raise exception 'Opening an Admin only line needs a reason';
  end if;
  new.changed_by := coalesce(new.changed_by, auth.uid());
  new.changed_at := now();
  return new;
end $$;
create trigger user_changes_guard before insert or update on public.user_changes
  for each row execute function public.user_change_guard();

-- every grant change is logged with before and after
create or replace function public.access_log_grants() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v jsonb;
begin
  v := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  insert into public.access_log (who, what, company_id, subject_user, item_key, before, after)
  values (auth.uid(), tg_table_name || ' ' || lower(tg_op), nullif(v->>'company_id','')::uuid, nullif(v->>'user_id','')::uuid, v->>'item_key',
          case when tg_op = 'INSERT' then null else to_jsonb(old) end,
          case when tg_op = 'DELETE' then null else to_jsonb(new) end);
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger role_grants_log after insert or update or delete on public.role_grants for each row execute function public.access_log_grants();
create trigger user_changes_log after insert or update or delete on public.user_changes for each row execute function public.access_log_grants();
create trigger user_roles_log after insert or update or delete on public.user_roles for each row execute function public.access_log_grants();

-- Effective access: all roles of the person in that company added together, then the person's own changes on top.
create or replace function public.has_access(p_user uuid, p_company uuid, p_item text, p_level text default 'see') returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
declare v_admin boolean; v_role boolean; v_chg record; v_item record;
begin
  select * into v_item from public.access_items where key = p_item and company_id = p_company;
  if not found then return false; end if;
  select exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id = p_user and ur.company_id = p_company and r.is_admin) into v_admin;
  if v_admin then return true; end if;
  select * into v_chg from public.user_changes where user_id = p_user and company_id = p_company and item_key = p_item;
  if found then
    if p_level = 'see' and v_chg.see is not null then return v_chg.see; end if;
    if p_level = 'edit' and v_chg.edit is not null then return v_chg.edit and coalesce(v_chg.see, true); end if;
    if p_level = 'approve' and v_chg.approve is not null then return v_chg.approve and coalesce(v_chg.see, true); end if;
  end if;
  if v_item.admin_only then return false; end if;
  select coalesce(bool_or(case p_level when 'see' then g.see when 'edit' then g.edit else g.approve end), false) into v_role
    from public.user_roles ur join public.role_grants g on g.role_id = ur.role_id
   where ur.user_id = p_user and ur.company_id = p_company and g.item_key = p_item;
  return v_role;
end $$;
revoke all on function public.has_access(uuid, uuid, text, text) from public, anon;
grant execute on function public.has_access(uuid, uuid, text, text) to authenticated;

-- RLS: everyone signed in can read the tree and roles of their own company; only company Admins read the rest or write anything.
alter table public.access_items enable row level security;
alter table public.roles enable row level security;
alter table public.role_grants enable row level security;
alter table public.user_roles enable row level security;
alter table public.user_changes enable row level security;
alter table public.user_yards enable row level security;
alter table public.access_log enable row level security;

create policy items_read on public.access_items for select to authenticated using (company_id = public.auth_tenant_id() or public.is_company_admin(company_id));
create policy items_admin on public.access_items for all to authenticated using (public.is_company_admin(company_id)) with check (public.is_company_admin(company_id));
create policy roles_read on public.roles for select to authenticated using (company_id = public.auth_tenant_id() or public.is_company_admin(company_id));
create policy roles_admin on public.roles for all to authenticated using (public.is_company_admin(company_id)) with check (public.is_company_admin(company_id));
create policy grants_admin on public.role_grants for all to authenticated
  using (public.is_company_admin(company_id)) with check (public.is_company_admin(company_id));
create policy user_roles_read on public.user_roles for select to authenticated using (user_id = auth.uid() or public.is_company_admin(company_id));
create policy user_roles_admin on public.user_roles for all to authenticated using (public.is_company_admin(company_id)) with check (public.is_company_admin(company_id));
create policy changes_read on public.user_changes for select to authenticated using (user_id = auth.uid() or public.is_company_admin(company_id));
create policy changes_admin on public.user_changes for all to authenticated using (public.is_company_admin(company_id)) with check (public.is_company_admin(company_id));
create policy yards_read on public.user_yards for select to authenticated using (user_id = auth.uid() or public.is_company_admin('20a3e5df-6695-4991-9d50-5f7cadbd57f8'::uuid));
create policy yards_admin on public.user_yards for all to authenticated using (public.is_company_admin('20a3e5df-6695-4991-9d50-5f7cadbd57f8'::uuid)) with check (public.is_company_admin('20a3e5df-6695-4991-9d50-5f7cadbd57f8'::uuid));
create policy log_admin on public.access_log for select to authenticated using (company_id is not null and public.is_company_admin(company_id));

-- Load the existing lines. RKS = 'rks' + 'both'; Kinetic = 'kinetic' + 'both'; Fedrex = 'fedrex' (+ 'both' where it applies is decided later).
-- A line key must be unique across companies in this table, so shared 'both' lines are stored once per company with the company's prefix.
-- (see 0573 for the seed; this file only creates the structure)
commit;
