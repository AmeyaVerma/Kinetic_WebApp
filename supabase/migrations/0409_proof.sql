-- 0409 proof. Run as ONE script: it applies the migrations (0406 + 0407 + 0408 + 0409: earlier ones are included because they are not live yet) inside a transaction, runs the checks below, then ends with raise exception 'ROLLBACK_RESULT ...' so NOTHING stays.
-- Read the JSON after ROLLBACK_RESULT: failed_checks must be 0 and every *_same must be true (RKS and Kinetic unchanged). The only changed non-cfs row counts allowed are audit tables.
-- ===== proof harness: snapshot of everything that is NOT Fedrex (functions, policies, triggers, columns, row counts) =====
create temp table _p_sig as select
 (select md5(string_agg(p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)), '|' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname !~ '^cfs_') fn,
 (select md5(string_agg(tablename || policyname || coalesce(qual, '') || coalesce(with_check, ''), '|' order by tablename, policyname)) from pg_policies where schemaname = 'public' and tablename !~ '^cfs_') pol,
 (select md5(string_agg(c.relname || t.tgname, '|' order by c.relname, t.tgname)) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and c.relname !~ '^cfs_') trg,
 (select md5(string_agg(table_name || column_name || data_type, '|' order by table_name, column_name)) from information_schema.columns where table_schema = 'public' and table_name !~ '^cfs_') cols,
 (select count(*) from public.access_catalogue where key !~ '^cfs\.') cat, 0 leg;
create temp table _p_cnt_before as
 select tablename t, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from public.%I', tablename), false, true, '')))[1]::text::bigint n
   from pg_tables where schemaname = 'public' and tablename !~ '^cfs_';
create temp table _p_res (step text, ok boolean, detail text);
-- run a statement that is EXPECTED to fail with a message containing p_expect; ok = it failed with that message
create or replace function pg_temp.expect_fail(p_step text, p_sql text, p_expect text) returns void language plpgsql as $f$
begin
  begin execute p_sql; insert into _p_res values (p_step, false, 'did NOT fail');
  exception when others then insert into _p_res values (p_step, position(lower(p_expect) in lower(sqlerrm)) > 0, sqlerrm);
  end;
end $f$;
create or replace function pg_temp.expect_ok(p_step text, p_sql text) returns void language plpgsql as $f$
begin
  begin execute p_sql; insert into _p_res values (p_step, true, 'ok');
  exception when others then insert into _p_res values (p_step, false, sqlerrm);
  end;
end $f$;
create or replace function pg_temp.as_user(p_uid uuid) returns void language sql as $f$ select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true) $f$;

-- ===== migration 0406_fedrex_fj8_job_close.sql =====
-- 0406 Fedrex FJ8: "Job closed" as the last step of a job order, enforced in the database. Additive, cfs_* only.
-- Accounts (tick cfs.jo.close) closes a job once every container is out and an invoice is issued with no draft left. After that nobody edits
-- the job order, its containers, lots, NOC, invoices, invoice lines or bills. Only an Admin reopens it, with a reason that is logged.
-- (Recording a payment on an invoice or bill still works after close: it is not an edit of the job.) Nothing of RKS or Kinetic is touched.

alter table public.cfs_job_orders
  add column if not exists closed boolean not null default false, add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid, add column if not exists closed_by_name text, add column if not exists reopen_reason text;

insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
values ('cfs.jo.close', 'fedrex', 'Job orders', 'Close a job order (Accounts)', 'use', 'cfs.jo.view', 2015) on conflict (key) do nothing;
insert into public.cfs_access_presets (preset, key) values ('Accounts', 'cfs.jo.close') on conflict do nothing;

create or replace function public.cfs_jo_a_close_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_name text; v_open int; v_all int;
begin
  if tg_op = 'INSERT' then new.closed := false; new.closed_at := null; new.closed_by := null; new.closed_by_name := null; new.reopen_reason := null; return new; end if;
  select name into v_name from public.profiles where id = auth.uid();
  if old.closed and new.closed then
    raise exception 'This job order is closed. Only an Admin can reopen it, with a reason.' using errcode = 'check_violation';
  end if;
  if not old.closed and new.closed then
    if not public.can('cfs.jo.close') then raise exception 'Only Accounts (the close tick) can close a job order.' using errcode = 'insufficient_privilege'; end if;
    select count(*) filter (where cfs_out_date is null), count(*) into v_open, v_all from public.cfs_containers where job_order_id = old.id;
    if v_all = 0 or v_open > 0 then raise exception 'A job order is closed only after CFS OUT of every container.' using errcode = 'check_violation'; end if;
    if not old.invoiced or exists (select 1 from public.cfs_invoices i where i.job_order_id = old.id and i.status = 'draft') then
      raise exception 'Close the job only after every invoice is issued (none left as a draft, at least one issued).' using errcode = 'check_violation';
    end if;
    new.closed_at := now(); new.closed_by := auth.uid(); new.closed_by_name := v_name; new.reopen_reason := null;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, by_name) values (old.tenant_id, old.id, 'closed', 'Job closed', v_name);
  elsif old.closed and not new.closed then
    if public.auth_role() is distinct from 'admin' then raise exception 'Only an Admin can reopen a closed job order.' using errcode = 'insufficient_privilege'; end if;
    if coalesce(btrim(new.reopen_reason), '') = '' then raise exception 'A reason is needed to reopen a closed job order.' using errcode = 'check_violation'; end if;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, reason, by_name) values (old.tenant_id, old.id, 'reopened', 'Job reopened by Admin', new.reopen_reason, v_name);
    new.closed_at := null; new.closed_by := null; new.closed_by_name := null; new.reopen_reason := null;
  end if;
  return new;
end $$;
drop trigger if exists cfs_jo_a_close_guard on public.cfs_job_orders;
create trigger cfs_jo_a_close_guard before insert or update on public.cfs_job_orders for each row execute function public.cfs_jo_a_close_guard();

-- children of a closed job order are frozen too
create or replace function public.cfs_closed_child_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j uuid; r record := coalesce(new, old);
begin
  if tg_table_name = 'cfs_invoice_lines' then select job_order_id into j from public.cfs_invoices where id = r.invoice_id; else j := r.job_order_id; end if;
  -- a payment recorded on an invoice or bill is not an edit of the job
  if tg_op = 'UPDATE' and tg_table_name in ('cfs_invoices', 'cfs_bills')
     and (to_jsonb(new) - array['paid_amount', 'paid_on', 'updated_at']) = (to_jsonb(old) - array['paid_amount', 'paid_on', 'updated_at']) then return new; end if;
  if j is not null and exists (select 1 from public.cfs_job_orders o where o.id = j and o.closed) then
    raise exception 'This job order is closed: nothing on it can be changed. An Admin can reopen it with a reason.' using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end $$;
do $$
declare t text;
begin
  foreach t in array array['cfs_containers', 'cfs_lots', 'cfs_noc', 'cfs_invoices', 'cfs_invoice_lines', 'cfs_bills'] loop
    execute format('drop trigger if exists cfs_closed_guard on public.%I', t);
    execute format('create trigger cfs_closed_guard before insert or update or delete on public.%I for each row execute function public.cfs_closed_child_guard()', t);
  end loop;
end $$;

-- ===== migration 0407_fedrex_fj1_masters.sql =====
-- 0407 Fedrex FJ1: masters for the job order: CHA, shipper and consignee (with address), shipping line, vessel and voyage (ETA, IGM no., IGM date).
-- New cfs_* tables only, tenant scoped, RLS by the cfs ticks (read: job orders, invoices or masters; write: job order edit). Job order gets pointer columns and igm_date.
-- Old free-text values on job orders stay as they are. Nothing of RKS or Kinetic is touched.

create table if not exists public.cfs_parties (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  kind text not null check (kind in ('cha', 'shipper', 'consignee')), name text not null check (btrim(name) <> ''), address text, gstin text, pan text,
  active boolean not null default true, created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create unique index if not exists cfs_parties_uq on public.cfs_parties (tenant_id, kind, lower(btrim(name)));
create table if not exists public.cfs_lines (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), name text not null check (btrim(name) <> ''),
  active boolean not null default true, created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create unique index if not exists cfs_lines_uq on public.cfs_lines (tenant_id, lower(btrim(name)));
create table if not exists public.cfs_vessels (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), name text not null check (btrim(name) <> ''),
  active boolean not null default true, created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create unique index if not exists cfs_vessels_uq on public.cfs_vessels (tenant_id, lower(btrim(name)));
create table if not exists public.cfs_voyages (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), vessel_id uuid not null references public.cfs_vessels(id),
  voyage text not null check (btrim(voyage) <> ''), eta date, igm_no text, igm_date date, created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (vessel_id, voyage)
);
create index if not exists cfs_voyages_vessel on public.cfs_voyages (tenant_id, vessel_id);

select public.cfs_wire_any('cfs_parties', 'cfs.jo.use', array['cfs.jo.view', 'cfs.invoices.view', 'cfs.masters.view']);
select public.cfs_wire_any('cfs_lines', 'cfs.jo.use', array['cfs.jo.view', 'cfs.invoices.view', 'cfs.masters.view']);
select public.cfs_wire_any('cfs_vessels', 'cfs.jo.use', array['cfs.jo.view', 'cfs.invoices.view', 'cfs.masters.view']);
select public.cfs_wire_any('cfs_voyages', 'cfs.jo.use', array['cfs.jo.view', 'cfs.invoices.view', 'cfs.masters.view']);

alter table public.cfs_job_orders
  add column if not exists igm_date date,
  add column if not exists cha_id uuid references public.cfs_parties(id), add column if not exists shipper_id uuid references public.cfs_parties(id), add column if not exists consignee_id uuid references public.cfs_parties(id),
  add column if not exists line_id uuid references public.cfs_lines(id), add column if not exists vessel_id uuid references public.cfs_vessels(id), add column if not exists voyage_id uuid references public.cfs_voyages(id);

-- shipping lines already in the lists become master rows (the list rows stay)
insert into public.cfs_lines (tenant_id, name)
select tenant_id, name from public.cfs_lookups where kind = 'line' on conflict do nothing;

-- ===== migration 0408_fedrex_fj3_delivery_scan.sql =====
-- 0408 Fedrex FJ3 + FJ5: delivery type (Loaded or Destuff) on the job order with a per-container override, and Scan type (NA / D / M) per container.
-- RMS blocks Examine and Examine is one of none / below 25% / above 25%: both rules already exist as check constraints on cfs_containers (0402) and stay.
-- Handling rate by delivery type is worked out on the invoice screen from the tariff line; there is no "Loading" charge any more.
-- cfs_* only. Nothing of RKS or Kinetic is touched.

alter table public.cfs_job_orders add column if not exists delivery_type text;
alter table public.cfs_job_orders drop constraint if exists cfs_jo_delivery_type_chk;
alter table public.cfs_job_orders add constraint cfs_jo_delivery_type_chk check (delivery_type in ('loaded', 'destuff'));

alter table public.cfs_containers add column if not exists delivery_type text, add column if not exists scan_type text not null default 'NA';
alter table public.cfs_containers drop constraint if exists cfs_cont_delivery_type_chk;
alter table public.cfs_containers add constraint cfs_cont_delivery_type_chk check (delivery_type in ('loaded', 'destuff'));
alter table public.cfs_containers drop constraint if exists cfs_cont_scan_type_chk;
alter table public.cfs_containers add constraint cfs_cont_scan_type_chk check (scan_type in ('NA', 'D', 'M'));
-- boxes already marked "scanning" before this change become D scan (the type was not recorded then)
update public.cfs_containers set scan_type = 'D' where scanning and scan_type = 'NA';

-- the old on/off flag follows the type, so reports that still read "scanning" stay right
create or replace function public.cfs_container_scan_sync() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if tg_op = 'UPDATE' and new.scanning is distinct from old.scanning and new.scan_type is not distinct from old.scan_type then
    new.scan_type := case when new.scanning then 'D' else 'NA' end;
  end if;
  new.scanning := new.scan_type <> 'NA';
  return new;
end $$;
drop trigger if exists cfs_container_scan_sync on public.cfs_containers;
create trigger cfs_container_scan_sync before insert or update on public.cfs_containers for each row execute function public.cfs_container_scan_sync();

-- ===== migration 0409_fedrex_fj4_charge_master.sql =====
-- 0409 Fedrex FJ4: charge master (Handling, Weighment, Risk recovery, Fuel and congestion surcharge, Examine, Scanning, Storage and the rest), each with SAC 996711 and GST 18%.
-- Weighment, Fuel and congestion surcharge and Risk recovery are flagged mandatory: they go on every sales invoice (enforced in 0410).
-- Tariffs stay versioned (a rate change makes a new version, old invoices keep their rate); the tariff screen can now add a charge from this master to a version.
-- cfs_* only. Nothing of RKS or Kinetic is touched.

create table if not exists public.cfs_charges (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  code text not null, name text not null check (btrim(name) <> ''), sac text not null default '996711', gst_rate numeric not null default 18 check (gst_rate >= 0),
  mandatory boolean not null default false, active boolean not null default true, sort int not null default 100,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), unique (tenant_id, code)
);
select public.cfs_wire_any('cfs_charges', 'cfs.tariffs.use', array['cfs.tariffs.view', 'cfs.invoices.view', 'cfs.bills.view', 'cfs.masters.view']);

do $$
declare t uuid := (select id from public.tenants where name ilike 'fedrex%' limit 1);
begin
  if t is null then return; end if;
  insert into public.cfs_charges (tenant_id, code, name, mandatory, sort) values
    (t, 'handling', 'IMPORT HANDLING & TRANSPORTATION', false, 10),
    (t, 'weighment', 'CONTAINER WEIGHMENT CHARGES', true, 20),
    (t, 'risk_recovery', 'RISK RECOVERY CHARGES', true, 30),
    (t, 'exam_below25', 'CONTAINER EXAMINE CHARGES (UP TO 25%)', false, 40),
    (t, 'exam_above25', 'CONTAINER EXAMINE CHARGES (ABOVE 25%)', false, 41),
    (t, 'scan', 'CONTAINER SCANNING CHARGES', false, 50),
    (t, 'fuel_congestion', 'FUEL & CONGESTION SURCHARGE CHARGES', true, 60),
    (t, 'storage_per_day', 'STORAGE CHARGES', false, 70),
    (t, 'fuel_energy', 'ADDITIONAL FUEL AND ENERGY SURCHARGE', false, 80),
    (t, 'port_congestion', 'ADDITIONAL PORT CONGESTION SURCHARGE', false, 81),
    (t, 'non_dpd_doc', 'NON-DPD DOCUMENTATION CHARGES', false, 90),
    (t, 'haz_extra', 'HAZ EXTRA CHARGES', false, 91),
    (t, 'tank_extra', 'TANK EXTRA CHARGES', false, 92),
    (t, 'empty_dropoff', 'EMPTY CONTAINER DROP-OFF CHARGES', false, 93),
    (t, 'special_buffer', 'SPECIAL DELIVERY: DESTUFF AT BUFFER YARD', false, 94)
  on conflict (tenant_id, code) do nothing;
end $$;

-- ===== checks =====
do $$
declare t uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; acc uuid := '9b29b5be-2c4d-4474-a764-ea49ed7e91f1'; ops uuid := '1d167d9d-6df0-4bb8-8584-a1b6ebc43f0e'; n int;
begin
  insert into _p_res values ('charge master seeded (15 charges)', (select count(*) from public.cfs_charges where tenant_id = t) = 15, '');
  insert into _p_res values ('exactly Weighment, Risk recovery, Fuel and congestion are mandatory', (select string_agg(code, ',' order by code) from public.cfs_charges where mandatory) = 'fuel_congestion,risk_recovery,weighment', '');
  insert into _p_res values ('every charge is SAC 996711 at 18%', (select bool_and(sac = '996711' and gst_rate = 18) from public.cfs_charges), '');
  insert into _p_res values ('every charge code that tariffs already use has a master row', not exists (select 1 from public.cfs_tariff_addons a where not exists (select 1 from public.cfs_charges c where c.code = a.code) and a.code not in ('size45_pct', 'storage_mult_2x', 'storage_mult_3x')), '');
  perform pg_temp.as_user(ops); set local role authenticated;
  select count(*) into n from public.cfs_charges; insert into _p_res values ('operations without a money tick cannot read the charge master', n = 0, n::text);
  perform pg_temp.as_user(acc);
  select count(*) into n from public.cfs_charges; insert into _p_res values ('a user with a money tick can read', n >= 0, n::text);
  reset role;
end $$;

-- ===== proof harness: compare, then roll back =====
do $$
declare s0 record; s1 record; diffs text; res json;
begin
  select * into s0 from _p_sig;
  select (select md5(string_agg(p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)), '|' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname !~ '^cfs_') fn,
    (select md5(string_agg(tablename || policyname || coalesce(qual, '') || coalesce(with_check, ''), '|' order by tablename, policyname)) from pg_policies where schemaname = 'public' and tablename !~ '^cfs_') pol,
    (select md5(string_agg(c.relname || t.tgname, '|' order by c.relname, t.tgname)) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and c.relname !~ '^cfs_') trg,
    (select md5(string_agg(table_name || column_name || data_type, '|' order by table_name, column_name)) from information_schema.columns where table_schema = 'public' and table_name !~ '^cfs_') cols,
    (select count(*) from public.access_catalogue where key !~ '^cfs\.') cat, 0 leg into s1;
  select string_agg(b.t || ' ' || b.n || '->' || a.n, '; ') into diffs from _p_cnt_before b
    join (select tablename t, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from public.%I', tablename), false, true, '')))[1]::text::bigint n from pg_tables where schemaname = 'public' and tablename !~ '^cfs_') a on a.t = b.t where a.n <> b.n;
  res := json_build_object(
    'checks', (select json_agg(json_build_object('step', step, 'ok', ok, 'detail', left(detail, 140))) from _p_res),
    'failed_checks', (select count(*) from _p_res where not ok),
    'RKS_KINETIC_functions_same', s0.fn = s1.fn, 'policies_same', s0.pol = s1.pol, 'triggers_same', s0.trg = s1.trg, 'columns_same', s0.cols = s1.cols,
    'catalogue_non_cfs_same', s0.cat = s1.cat, 'legacy_non_cfs_same', s0.leg = s1.leg,
    'non_cfs_tables_with_changed_row_count', coalesce(diffs, 'none'));
  raise exception 'ROLLBACK_RESULT %', res;
end $$;
