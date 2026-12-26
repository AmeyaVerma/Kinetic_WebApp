-- A second run stops here and changes nothing; 3902_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3902 and signature = '(done)') then raise exception '3902 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3902 (Siddharth, 26 Dec: "make the master organisation same as rks as well"): Fedrex masters. Fedrex tables (cfs_*) only; no RKS or Kinetic table, function or row is touched.
--  1. Customers, vendors, CHAs, shippers and consignees get branches (own GSTIN and address), contacts and documents, as the RKS party page has.
--     A merge takes them along to the entry that is kept; removing an unused entry removes them with it.
--  2. New lists: empty depots and ports.
--  3. A sales invoice can be billed to a branch of the customer: its GSTIN, address and state go on the invoice.
insert into public._functions_before (migration, signature, body)
select 3902, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.cfs_save_invoice(jsonb,jsonb,jsonb)']) x on conflict do nothing;

create table if not exists public.cfs_party_branches (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), owner_table text not null check (owner_table in ('cfs_customers', 'cfs_vendors', 'cfs_parties')), owner_id uuid not null,
  name text not null check (btrim(name) <> ''), gstin text, address text, city text, state text, pincode text, active boolean not null default true,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create index if not exists cfs_party_branches_owner on public.cfs_party_branches (tenant_id, owner_id);
create table if not exists public.cfs_party_contacts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), owner_table text not null check (owner_table in ('cfs_customers', 'cfs_vendors', 'cfs_parties')), owner_id uuid not null,
  name text not null check (btrim(name) <> ''), role text, phone text, email text, active boolean not null default true,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create index if not exists cfs_party_contacts_owner on public.cfs_party_contacts (tenant_id, owner_id);
create table if not exists public.cfs_party_docs (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), owner_table text not null check (owner_table in ('cfs_customers', 'cfs_vendors', 'cfs_parties')), owner_id uuid not null,
  kind text not null default 'Other', file_name text not null, storage_path text not null, size_bytes bigint, removed_at timestamptz, removed_by_name text,
  uploaded_by uuid default auth.uid(), by_name text, at timestamptz not null default now()
);
create index if not exists cfs_party_docs_owner on public.cfs_party_docs (tenant_id, owner_id);
select public.cfs_wire_any('cfs_party_branches', 'cfs.masters.use', array['cfs.masters.view', 'cfs.invoices.view', 'cfs.bills.view']);
select public.cfs_wire_any('cfs_party_contacts', 'cfs.masters.use', array['cfs.masters.view', 'cfs.jo.view']);
select public.cfs_wire('cfs_party_docs', 'cfs.masters');

-- the owner must be an entry of the same company
create or replace function public.cfs_party_child_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare ok boolean;
begin
  if tg_op = 'UPDATE' and (new.owner_table, new.tenant_id) is distinct from (old.owner_table, old.tenant_id) then raise exception 'This belongs to another entry.'; end if;
  if new.owner_table not in ('cfs_customers', 'cfs_vendors', 'cfs_parties') then raise exception 'Unknown master.'; end if;
  execute format('select exists (select 1 from public.%I where id = $1 and tenant_id = $2)', new.owner_table) into ok using new.owner_id, new.tenant_id;
  if not ok then raise exception 'Entry not found.'; end if;
  return new;
end $$;
-- merged: everything moves to the one kept; deleted: it goes with the entry
create or replace function public.cfs_party_children() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'DELETE' then
    delete from public.cfs_party_branches where owner_table = tg_table_name and owner_id = old.id;
    delete from public.cfs_party_contacts where owner_table = tg_table_name and owner_id = old.id;
    delete from public.cfs_party_docs where owner_table = tg_table_name and owner_id = old.id;
  elsif new.merged_into is not null and old.merged_into is null then
    update public.cfs_party_branches set owner_id = new.merged_into where owner_table = tg_table_name and owner_id = new.id;
    update public.cfs_party_contacts set owner_id = new.merged_into where owner_table = tg_table_name and owner_id = new.id;
    update public.cfs_party_docs set owner_id = new.merged_into where owner_table = tg_table_name and owner_id = new.id;
  end if;
  return null;
end $$;
do $t$ declare x text; begin
  foreach x in array array['cfs_party_branches', 'cfs_party_contacts', 'cfs_party_docs'] loop
    execute format('drop trigger if exists cfs_party_child_guard on public.%I', x);
    execute format('create trigger cfs_party_child_guard before insert or update on public.%I for each row execute function public.cfs_party_child_guard()', x);
  end loop;
  foreach x in array array['cfs_customers', 'cfs_vendors', 'cfs_parties'] loop
    execute format('drop trigger if exists cfs_party_children on public.%I', x);
    execute format('create trigger cfs_party_children after update or delete on public.%I for each row execute function public.cfs_party_children()', x);
  end loop;
end $t$;

-- 2. depots and ports
alter table public.cfs_lookups drop constraint if exists cfs_lookups_kind_check;
alter table public.cfs_lookups add constraint cfs_lookups_kind_check check (kind in ('line', 'size', 'ctype', 'cargo', 'delivery', 'cha', 'depot', 'port'));

-- Fedrex handles Nhava Sheva only (Siddharth, 26 Dec): its container terminals, picked on the job order; more can be added in Masters > Lists
insert into public.cfs_lookups (tenant_id, kind, name, sort)
select t.id, 'port', v.n, v.s from public.tenants t cross join (values ('NSFT', 1), ('NSICT', 2), ('NSIGT', 3), ('GTI (APM Terminals)', 4), ('BMCT (PSA)', 5)) v(n, s)
 where public.is_fedrex_tenant(t.id) and not exists (select 1 from public.cfs_lookups l where l.tenant_id = t.id and l.kind = 'port' and lower(l.name) = lower(v.n));

-- 3. billed to a branch
alter table public.cfs_invoices add column if not exists branch_id uuid references public.cfs_party_branches(id);
do $f$
declare d text := pg_get_functiondef('public.cfs_save_invoice(jsonb,jsonb,jsonb)'::regprocedure); a text; b text;
begin
  a := $x$raise exception 'The billing party must be picked from the customer master.'; end if;$x$;
  b := $x$perform set_config('cfs.inv_rpc', '', true);
  return v_id;$x$;
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 or (length(d) - length(replace(d, b, ''))) / length(b) <> 1 then raise exception 'cfs_save_invoice is not the one of 2440. Nothing was changed.'; end if;
  d := replace(d, a, a || $x$
  -- 3902: billed to a branch of this customer: its GSTIN, address and state are the ones on the invoice
  if nullif(p_invoice->>'branch_id', '') is not null then
    select coalesce(nullif(btrim(b.gstin), ''), cu.gstin), coalesce(nullif(concat_ws(', ', nullif(btrim(b.address), ''), nullif(btrim(b.city), ''), nullif(btrim(b.pincode), '')), ''), cu.address), coalesce(nullif(btrim(b.state), ''), cu.state)
      into cu.gstin, cu.address, cu.state from public.cfs_party_branches b where b.id = (p_invoice->>'branch_id')::uuid and b.owner_table = 'cfs_customers' and b.owner_id = cu.id and b.tenant_id = t;
    if not found then raise exception 'That branch is not one of this customer.'; end if;
  end if;$x$);
  d := replace(d, b, $x$update public.cfs_invoices set branch_id = nullif(p_invoice->>'branch_id', '')::uuid where id = v_id;
  $x$ || b);
  execute d;
end $f$;

do $r$ declare f text; begin
  foreach f in array array['cfs_party_child_guard()', 'cfs_party_children()'] loop execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop;
end $r$;
insert into public._functions_before (migration, signature, body) values (3902, '(done)', 'select 1');
notify pgrst, 'reload schema';
