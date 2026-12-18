-- 0411 proof. Run as ONE script: it applies the migrations (0406 + 0407 + 0408 + 0409 + 0410 + 0411: earlier ones are included because they are not live yet) inside a transaction, runs the checks below, then ends with raise exception 'ROLLBACK_RESULT ...' so NOTHING stays.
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

-- ===== migration 0410_fedrex_fj6_fj7_invoice.sql =====
-- 0410 Fedrex FJ6 + FJ7: sales invoice in the Fedrex Tax Invoice shape.
--  * billing party is picked from the customer master only (name, GSTIN, address, PAN, state are copied from the master by the server, never typed);
--  * CHA, consignee, vessel, line, IGM, item, BE, RCM and payment mode are saved on the invoice, so a printed invoice never changes afterwards;
--  * one line per service (qty = number of containers) plus a frozen container table (size, cargo, scan, examine, weight, gate-in, storage from/to, days, storage charges);
--  * the mandatory charges of the charge master (Weighment, Risk recovery, Fuel and congestion surcharge) must be on every invoice that belongs to a job order.
-- cfs_* only. The old two-argument cfs_save_invoice is replaced by a three-argument one (the third argument, containers, may be left out).

alter table public.cfs_invoices
  add column if not exists customer_pan text, add column if not exists customer_state text, add column if not exists cha_name text, add column if not exists consignee_name text,
  add column if not exists rcm text not null default 'No', add column if not exists payment_mode text not null default 'NEFT/RTGS',
  add column if not exists igm_no text, add column if not exists igm_date date, add column if not exists item_no text, add column if not exists boe_no text, add column if not exists boe_date date,
  add column if not exists vessel text, add column if not exists line_name text, add column if not exists item_desc text;
alter table public.cfs_invoice_lines add column if not exists charge_code text;

create table if not exists public.cfs_invoice_containers (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), invoice_id uuid not null references public.cfs_invoices(id),
  sr int not null, container_id uuid references public.cfs_containers(id), container_no text not null, size text, cargo text, scan_type text, examine text, weight numeric,
  gate_in date, storage_from date, storage_to date, total_days int, storage_charges numeric not null default 0
);
create index if not exists cfs_invc_inv on public.cfs_invoice_containers (tenant_id, invoice_id);
select public.cfs_wire('cfs_invoice_containers', 'cfs.invoices');

-- container rows follow the same rule as lines: only while the invoice is a draft
create or replace function public.cfs_invoice_container_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare st text;
begin
  select status into st from public.cfs_invoices where id = coalesce(new.invoice_id, old.invoice_id);
  if st is distinct from 'draft' and coalesce(current_setting('cfs.inv_rpc', true), '') <> '1' then raise exception 'The container table of an issued invoice is frozen.'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists cfs_invoice_container_guard on public.cfs_invoice_containers;
create trigger cfs_invoice_container_guard before insert or update or delete on public.cfs_invoice_containers for each row execute function public.cfs_invoice_container_guard();

-- closed-job freeze also covers the new table
create or replace function public.cfs_closed_child_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j uuid; r record := coalesce(new, old);
begin
  if tg_table_name in ('cfs_invoice_lines', 'cfs_invoice_containers') then select job_order_id into j from public.cfs_invoices where id = r.invoice_id;
  elsif tg_table_name = 'cfs_bill_lines' then select job_order_id into j from public.cfs_bills where id = r.bill_id;
  else j := r.job_order_id; end if;
  if tg_op = 'UPDATE' and tg_table_name in ('cfs_invoices', 'cfs_bills')
     and (to_jsonb(new) - array['paid_amount', 'paid_on', 'updated_at']) = (to_jsonb(old) - array['paid_amount', 'paid_on', 'updated_at']) then return new; end if;
  if j is not null and exists (select 1 from public.cfs_job_orders o where o.id = j and o.closed) then
    raise exception 'This job order is closed: nothing on it can be changed. An Admin can reopen it with a reason.' using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists cfs_closed_guard on public.cfs_invoice_containers;
create trigger cfs_closed_guard before insert or update or delete on public.cfs_invoice_containers for each row execute function public.cfs_closed_child_guard();

drop function if exists public.cfs_save_invoice(jsonb, jsonb);
create or replace function public.cfs_save_invoice(p_invoice jsonb, p_lines jsonb, p_containers jsonb default '[]'::jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); v_id uuid := nullif(p_invoice->>'id', '')::uuid; v_sub numeric; v_mode text := coalesce(p_invoice->>'gst_mode', 'intra'); v_cg numeric := 0; v_sg numeric := 0; v_ig numeric := 0;
  l jsonb; i int := 0; cu public.cfs_customers; v_jo uuid := nullif(p_invoice->>'job_order_id', '')::uuid; v_sac text := coalesce(nullif(p_invoice->>'sac', ''), '996711'); m text;
begin
  if not public.cfs_ok(t, 'cfs.invoices.use') then raise exception 'Not allowed.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'The invoice has no lines.'; end if;
  select * into cu from public.cfs_customers where id = nullif(p_invoice->>'customer_id', '')::uuid and tenant_id = t;
  if not found then raise exception 'The billing party must be picked from the customer master.'; end if;
  if v_jo is not null then
    for m in select c.name from public.cfs_charges c where c.tenant_id = t and c.mandatory and c.active
             and not exists (select 1 from jsonb_array_elements(p_lines) x where x->>'charge_code' = c.code) loop
      raise exception 'The mandatory charge % must be on the invoice.', m;
    end loop;
  end if;
  select coalesce(sum(coalesce((x->>'qty')::numeric, 1) * coalesce((x->>'rate')::numeric, 0)), 0) into v_sub from jsonb_array_elements(p_lines) x;
  if v_mode = 'intra' then v_cg := round(v_sub * 0.09, 2); v_sg := v_cg; elsif v_mode = 'inter' then v_ig := round(v_sub * 0.18, 2); end if;
  perform set_config('cfs.inv_rpc', '1', true);
  if v_id is null then
    insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, invoice_date, job_order_id, lot_id, customer_id, customer_name, customer_gstin, customer_address, customer_pan, customer_state, place_of_supply, bl_no, sac, gst_mode,
      subtotal, cgst, sgst, igst, total, irn, remarks, status, created_by_name, cha_name, consignee_name, rcm, payment_mode, igm_no, igm_date, item_no, boe_no, boe_date, vessel, line_name, item_desc)
    values (t, p_invoice->>'partner_code', btrim(p_invoice->>'invoice_no'), coalesce((p_invoice->>'invoice_date')::date, current_date), v_jo, nullif(p_invoice->>'lot_id', '')::uuid, cu.id,
      cu.name, cu.gstin, cu.address, cu.pan, cu.state, p_invoice->>'place_of_supply', p_invoice->>'bl_no', v_sac, v_mode, v_sub, v_cg, v_sg, v_ig, v_sub + v_cg + v_sg + v_ig, nullif(p_invoice->>'irn', ''), nullif(p_invoice->>'remarks', ''), 'draft', p_invoice->>'created_by_name',
      nullif(p_invoice->>'cha_name', ''), nullif(p_invoice->>'consignee_name', ''), coalesce(nullif(p_invoice->>'rcm', ''), 'No'), coalesce(nullif(p_invoice->>'payment_mode', ''), 'NEFT/RTGS'),
      nullif(p_invoice->>'igm_no', ''), nullif(p_invoice->>'igm_date', '')::date, nullif(p_invoice->>'item_no', ''), nullif(p_invoice->>'boe_no', ''), nullif(p_invoice->>'boe_date', '')::date, nullif(p_invoice->>'vessel', ''), nullif(p_invoice->>'line_name', ''), nullif(p_invoice->>'item_desc', ''))
    returning id into v_id;
  else
    if not exists (select 1 from public.cfs_invoices where id = v_id and tenant_id = t and status = 'draft') then raise exception 'Only a draft can be saved again.'; end if;
    update public.cfs_invoices set invoice_no = btrim(p_invoice->>'invoice_no'), invoice_date = coalesce((p_invoice->>'invoice_date')::date, invoice_date), gst_mode = v_mode, subtotal = v_sub, cgst = v_cg, sgst = v_sg, igst = v_ig, total = v_sub + v_cg + v_sg + v_ig,
      customer_id = cu.id, customer_name = cu.name, customer_gstin = cu.gstin, customer_address = cu.address, customer_pan = cu.pan, customer_state = cu.state, sac = v_sac,
      irn = nullif(p_invoice->>'irn', ''), remarks = nullif(p_invoice->>'remarks', ''), place_of_supply = p_invoice->>'place_of_supply', needs_refresh = false,
      cha_name = nullif(p_invoice->>'cha_name', ''), consignee_name = nullif(p_invoice->>'consignee_name', ''), rcm = coalesce(nullif(p_invoice->>'rcm', ''), 'No'), payment_mode = coalesce(nullif(p_invoice->>'payment_mode', ''), 'NEFT/RTGS'),
      igm_no = nullif(p_invoice->>'igm_no', ''), igm_date = nullif(p_invoice->>'igm_date', '')::date, item_no = nullif(p_invoice->>'item_no', ''), boe_no = nullif(p_invoice->>'boe_no', ''), boe_date = nullif(p_invoice->>'boe_date', '')::date,
      vessel = nullif(p_invoice->>'vessel', ''), line_name = nullif(p_invoice->>'line_name', ''), item_desc = nullif(p_invoice->>'item_desc', '') where id = v_id;
    delete from public.cfs_invoice_lines where invoice_id = v_id;
    delete from public.cfs_invoice_containers where invoice_id = v_id;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    insert into public.cfs_invoice_lines (tenant_id, invoice_id, sr, description, container_id, container_no, sac, qty, rate, amount, tariff_note, charge_code)
    values (t, v_id, i, l->>'description', nullif(l->>'container_id', '')::uuid, nullif(l->>'container_no', ''), coalesce(nullif(l->>'sac', ''), v_sac), coalesce((l->>'qty')::numeric, 1), coalesce((l->>'rate')::numeric, 0),
      coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0), nullif(l->>'note', ''), nullif(l->>'charge_code', ''));
  end loop;
  i := 0;
  for l in select * from jsonb_array_elements(coalesce(p_containers, '[]')) loop
    i := i + 1;
    insert into public.cfs_invoice_containers (tenant_id, invoice_id, sr, container_id, container_no, size, cargo, scan_type, examine, weight, gate_in, storage_from, storage_to, total_days, storage_charges)
    values (t, v_id, i, nullif(l->>'container_id', '')::uuid, l->>'container_no', l->>'size', l->>'cargo', l->>'scan_type', l->>'examine', nullif(l->>'weight', '')::numeric, nullif(l->>'gate_in', '')::date,
      nullif(l->>'storage_from', '')::date, nullif(l->>'storage_to', '')::date, nullif(l->>'total_days', '')::int, coalesce((l->>'storage_charges')::numeric, 0));
  end loop;
  perform set_config('cfs.inv_rpc', '', true);
  return v_id;
end $$;
revoke all on function public.cfs_save_invoice(jsonb, jsonb, jsonb) from public, anon; grant execute on function public.cfs_save_invoice(jsonb, jsonb, jsonb) to authenticated;

-- ===== migration 0411_fedrex_fj9_bills.sql =====
-- 0411 Fedrex FJ9: purchase bills get the same line structure as sales invoices: lines from the charge master (charge, qty, rate, GST), the vendor's own bill number and date,
-- a link to the job order and to a container per line, and the GST split (CGST+SGST or IGST). Totals are worked out here, never trusted from the screen.
-- Bills already entered keep their single total and have no lines. cfs_* only.

alter table public.cfs_bills add column if not exists gst_mode text not null default 'intra', add column if not exists cgst numeric not null default 0, add column if not exists sgst numeric not null default 0, add column if not exists igst numeric not null default 0;
alter table public.cfs_bills drop constraint if exists cfs_bills_gst_mode_chk;
alter table public.cfs_bills add constraint cfs_bills_gst_mode_chk check (gst_mode in ('intra', 'inter', 'none'));

create table if not exists public.cfs_bill_lines (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), bill_id uuid not null references public.cfs_bills(id),
  sr int not null, charge_id uuid references public.cfs_charges(id), charge_code text, description text not null, container_id uuid references public.cfs_containers(id), container_no text, sac text,
  qty numeric not null default 1, rate numeric not null default 0, amount numeric not null default 0, gst_rate numeric not null default 18, gst_amount numeric not null default 0
);
create index if not exists cfs_billl_bill on public.cfs_bill_lines (tenant_id, bill_id);
select public.cfs_wire('cfs_bill_lines', 'cfs.bills');
drop trigger if exists cfs_closed_guard on public.cfs_bill_lines;
create trigger cfs_closed_guard before insert or update or delete on public.cfs_bill_lines for each row execute function public.cfs_closed_child_guard();

create or replace function public.cfs_save_bill(p_bill jsonb, p_lines jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); v_id uuid := nullif(p_bill->>'id', '')::uuid; v_mode text := coalesce(nullif(p_bill->>'gst_mode', ''), 'intra');
  v_sub numeric := 0; v_gst numeric := 0; v_cg numeric := 0; v_sg numeric := 0; v_ig numeric := 0; l jsonb; i int := 0; vd public.cfs_vendors; v_name text; v_jo uuid := nullif(p_bill->>'job_order_id', '')::uuid;
  v_pc text; v_amt numeric; v_g numeric;
begin
  if not public.cfs_ok(t, 'cfs.bills.use') then raise exception 'Not allowed.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'The bill has no lines.'; end if;
  if coalesce(btrim(p_bill->>'bill_no'), '') = '' then raise exception 'The vendor''s bill number is needed.'; end if;
  if v_mode not in ('intra', 'inter', 'none') then raise exception 'GST type must be CGST+SGST, IGST or none.'; end if;
  select * into vd from public.cfs_vendors where id = nullif(p_bill->>'vendor_id', '')::uuid and tenant_id = t;
  v_name := coalesce(vd.name, nullif(btrim(p_bill->>'vendor_name'), ''));
  if v_name is null then raise exception 'Pick the vendor.'; end if;
  if v_jo is not null then select partner_code into v_pc from public.cfs_job_orders where id = v_jo and tenant_id = t; if not found then raise exception 'Job order not found.'; end if; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_amt := coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0);
    v_g := case when v_mode = 'none' then 0 else round(v_amt * coalesce((l->>'gst_rate')::numeric, 18) / 100, 2) end;
    v_sub := v_sub + v_amt; v_gst := v_gst + v_g;
  end loop;
  if v_mode = 'intra' then v_cg := round(v_gst / 2, 2); v_sg := v_gst - v_cg; elsif v_mode = 'inter' then v_ig := v_gst; end if;
  if v_id is null then
    insert into public.cfs_bills (tenant_id, bill_no, bill_date, vendor_id, vendor_name, job_order_id, partner_code, description, subtotal, gst, total, due_date, created_by_name, gst_mode, cgst, sgst, igst)
    values (t, btrim(p_bill->>'bill_no'), coalesce((p_bill->>'bill_date')::date, current_date), vd.id, v_name, v_jo, v_pc, nullif(p_bill->>'description', ''), v_sub, v_gst, v_sub + v_gst, nullif(p_bill->>'due_date', '')::date, p_bill->>'created_by_name', v_mode, v_cg, v_sg, v_ig)
    returning id into v_id;
  else
    if not exists (select 1 from public.cfs_bills where id = v_id and tenant_id = t) then raise exception 'Bill not found.'; end if;
    if exists (select 1 from public.cfs_bills where id = v_id and paid_amount > 0) then raise exception 'A bill with a payment recorded cannot be changed.'; end if;
    update public.cfs_bills set bill_no = btrim(p_bill->>'bill_no'), bill_date = coalesce((p_bill->>'bill_date')::date, bill_date), vendor_id = vd.id, vendor_name = v_name, job_order_id = v_jo, partner_code = v_pc,
      description = nullif(p_bill->>'description', ''), subtotal = v_sub, gst = v_gst, total = v_sub + v_gst, due_date = nullif(p_bill->>'due_date', '')::date, gst_mode = v_mode, cgst = v_cg, sgst = v_sg, igst = v_ig, updated_at = now() where id = v_id;
    delete from public.cfs_bill_lines where bill_id = v_id;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1; v_amt := coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0);
    insert into public.cfs_bill_lines (tenant_id, bill_id, sr, charge_id, charge_code, description, container_id, container_no, sac, qty, rate, amount, gst_rate, gst_amount)
    values (t, v_id, i, nullif(l->>'charge_id', '')::uuid, nullif(l->>'charge_code', ''), l->>'description', nullif(l->>'container_id', '')::uuid, nullif(l->>'container_no', ''), coalesce(nullif(l->>'sac', ''), '996711'),
      coalesce((l->>'qty')::numeric, 1), coalesce((l->>'rate')::numeric, 0), v_amt, coalesce((l->>'gst_rate')::numeric, 18), case when v_mode = 'none' then 0 else round(v_amt * coalesce((l->>'gst_rate')::numeric, 18) / 100, 2) end);
  end loop;
  return v_id;
end $$;
revoke all on function public.cfs_save_bill(jsonb, jsonb) from public, anon; grant execute on function public.cfs_save_bill(jsonb, jsonb) to authenticated;

-- ===== checks =====
do $$
declare t uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; j uuid; j2 uuid; c uuid; inv uuid;
  adm uuid := '4d502a85-6b6e-42d2-86a8-42bfda6f7e70'; stf uuid := '95c09b4c-f4be-4fdb-9e15-5925e3d4d71a';
begin
  insert into _p_res values ('close key exists in catalogue', exists (select 1 from public.access_catalogue where key = 'cfs.jo.close' and company = 'fedrex'), '');
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_name, bl_no, eta, status, invoiced) values (t, 'MSWC', 'TEST PROOF', 'TESTBL1', current_date, 'draft', true) returning id into j;
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_name, bl_no, eta, status, invoiced) values (t, 'MSWC', 'TEST PROOF OPEN', 'TESTBL2', current_date, 'draft', false) returning id into j2;
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, cfs_in_date, cfs_out_date) values (t, j, 'TEST1234567', '20GP', current_date, current_date) returning id into c;
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, cfs_in_date) values (t, j2, 'TEST7654321', '20GP', current_date);
  insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, customer_name, job_order_id) values (t, 'MSWC', 'TEST-PROOF-1', 'TEST PROOF', j) returning id into inv;
  insert into _p_res values ('draft invoice blocks close', false, 'placeholder'); delete from _p_res where detail = 'placeholder';
  perform pg_temp.as_user(adm);
  perform pg_temp.expect_fail('close refused while an invoice is still a draft', format('update public.cfs_job_orders set closed = true where id = %L', j), 'issued');
  perform set_config('cfs.inv_issue', '1', true); update public.cfs_invoices set status = 'issued' where id = inv; perform set_config('cfs.inv_issue', '', true);
  perform pg_temp.as_user(stf);
  perform pg_temp.expect_fail('staff without the close tick cannot close', format('update public.cfs_job_orders set closed = true where id = %L', j), 'close');
  perform pg_temp.as_user(adm);
  perform pg_temp.expect_fail('cannot close while a container is not out', format('update public.cfs_job_orders set closed = true, invoiced = true where id = %L', j2), 'CFS OUT');
  perform pg_temp.expect_ok('Admin (holds the tick) closes a finished job', format('update public.cfs_job_orders set closed = true where id = %L', j));
  insert into _p_res values ('closed flag, time and name are set', (select closed and closed_at is not null and closed_by_name is not null from public.cfs_job_orders where id = j), '');
  insert into _p_res values ('close is logged in history', exists (select 1 from public.cfs_jo_events where job_order_id = j and kind = 'closed'), '');
  perform pg_temp.expect_fail('closed job order: edit refused', format('update public.cfs_job_orders set cargo_desc = %L where id = %L', 'x', j), 'closed');
  perform pg_temp.expect_fail('closed job order: container edit refused', format('update public.cfs_containers set seal_no = %L where id = %L', 'x', c), 'closed');
  perform pg_temp.expect_fail('closed job order: new container refused', format('insert into public.cfs_containers (tenant_id, job_order_id, container_no) values (%L, %L, %L)', t, j, 'TEST1111111'), 'closed');
  perform pg_temp.expect_fail('closed job order: invoice cancel refused', format('update public.cfs_invoices set status = %L, cancel_reason = %L where id = %L', 'cancelled', 'x', inv), 'closed');
  perform pg_temp.expect_ok('payment on a closed job invoice still allowed', format('update public.cfs_invoices set paid_amount = 1, paid_on = current_date where id = %L', inv));
  perform pg_temp.as_user(stf);
  perform pg_temp.expect_fail('staff cannot reopen', format('update public.cfs_job_orders set closed = false, reopen_reason = %L where id = %L', 'why', j), 'Admin');
  perform pg_temp.as_user(adm);
  perform pg_temp.expect_fail('reopen without a reason refused', format('update public.cfs_job_orders set closed = false where id = %L', j), 'reason');
  perform pg_temp.expect_ok('Admin reopens with a reason', format('update public.cfs_job_orders set closed = false, reopen_reason = %L where id = %L', 'TEST reopen', j));
  insert into _p_res values ('reopen is logged with the reason', exists (select 1 from public.cfs_jo_events where job_order_id = j and kind = 'reopened' and reason = 'TEST reopen'), '');
  perform pg_temp.expect_ok('after reopen the container can be edited again', format('update public.cfs_containers set seal_no = %L where id = %L', 'x', c));
end $$;
do $$
declare t uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; doc uuid := '4273ffce-1928-44cc-ba33-556e63ed12fc'; ops uuid := '1d167d9d-6df0-4bb8-8584-a1b6ebc43f0e'; v uuid; n int;
begin
  insert into _p_res values ('four master tables exist with RLS on', (select count(*) = 4 and bool_and(relrowsecurity) from pg_class where relname in ('cfs_parties', 'cfs_lines', 'cfs_vessels', 'cfs_voyages') and relnamespace = 'public'::regnamespace), '');
  insert into _p_res values ('shipping lines seeded from the existing list', (select count(*) from public.cfs_lines) = (select count(*) from public.cfs_lookups where kind = 'line'), '');
  perform pg_temp.as_user(doc); set local role authenticated;
  perform pg_temp.expect_ok('documentation user adds a CHA with address', format('insert into public.cfs_parties (tenant_id, kind, name, address) values (%L, %L, %L, %L)', t, 'cha', 'TEST CHA', 'TEST address'));
  perform pg_temp.expect_fail('same CHA name twice refused', format('insert into public.cfs_parties (tenant_id, kind, name) values (%L, %L, %L)', t, 'cha', 'test cha'), 'duplicate');
  perform pg_temp.expect_ok('add shipper and consignee', format('insert into public.cfs_parties (tenant_id, kind, name, address) values (%L, %L, %L, %L), (%L, %L, %L, %L)', t, 'shipper', 'TEST SHIPPER', 'x', t, 'consignee', 'TEST CONSIGNEE', 'y'));
  perform pg_temp.expect_ok('add a shipping line', format('insert into public.cfs_lines (tenant_id, name) values (%L, %L)', t, 'TEST LINE'));
  perform pg_temp.expect_ok('add vessel', format('insert into public.cfs_vessels (tenant_id, name) values (%L, %L)', t, 'TEST VESSEL'));
  select id into v from public.cfs_vessels where name = 'TEST VESSEL';
  perform pg_temp.expect_ok('add voyage with ETA, IGM no and IGM date', format('insert into public.cfs_voyages (tenant_id, vessel_id, voyage, eta, igm_no, igm_date) values (%L, %L, %L, current_date, %L, current_date)', t, v, '001W', '1234567'));
  perform pg_temp.as_user(ops);
  select count(*) into n from public.cfs_parties;
  insert into _p_res values ('operations (job order view tick) can read masters', n >= 3, n::text);
  perform pg_temp.as_user('9b29b5be-2c4d-4474-a764-ea49ed7e91f1');
  perform pg_temp.expect_fail('accounts (no job order edit tick) cannot add a party', format('insert into public.cfs_parties (tenant_id, kind, name) values (%L, %L, %L)', t, 'cha', 'TEST NOPE'), 'row-level security');
  reset role;
  insert into _p_res values ('job order has the new pointer columns', (select count(*) = 7 from information_schema.columns where table_name = 'cfs_job_orders' and column_name in ('igm_date', 'cha_id', 'shipper_id', 'consignee_id', 'line_id', 'vessel_id', 'voyage_id')), '');
end $$;
do $$
declare t uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; j uuid; c uuid;
begin
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_name, bl_no, eta, status, delivery_type) values (t, 'MSWC', 'TEST PROOF', 'TESTBL3', current_date, 'draft', 'loaded') returning id into j;
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, cfs_in_date) values (t, j, 'TEST3333333', '20GP', current_date) returning id into c;
  insert into _p_res values ('new container starts with scan type NA and no override', (select scan_type = 'NA' and delivery_type is null and not scanning from public.cfs_containers where id = c), '');
  perform pg_temp.expect_ok('scan type D', format('update public.cfs_containers set scan_type = %L where id = %L', 'D', c));
  insert into _p_res values ('scan type D sets the old scanning flag', (select scanning from public.cfs_containers where id = c), '');
  perform pg_temp.expect_ok('scan type back to NA', format('update public.cfs_containers set scan_type = %L where id = %L', 'NA', c));
  insert into _p_res values ('NA clears the scanning flag', (select not scanning from public.cfs_containers where id = c), '');
  perform pg_temp.expect_fail('scan type X refused', format('update public.cfs_containers set scan_type = %L where id = %L', 'X', c), 'scan_type');
  perform pg_temp.expect_fail('delivery type "both" refused', format('update public.cfs_job_orders set delivery_type = %L where id = %L', 'both', j), 'delivery_type');
  perform pg_temp.expect_ok('container override to destuff', format('update public.cfs_containers set delivery_type = %L where id = %L', 'destuff', c));
  perform pg_temp.expect_fail('RMS with an examine tick refused (database)', format('update public.cfs_containers set rms = true, below25 = true where id = %L', c), 'check');
  perform pg_temp.expect_fail('below and above 25% together refused', format('update public.cfs_containers set below25 = true, above25 = true where id = %L', c), 'check');
  perform pg_temp.expect_ok('RMS alone is fine', format('update public.cfs_containers set rms = true where id = %L', c));
end $$;
do $$
declare t uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; acc uuid := '9b29b5be-2c4d-4474-a764-ea49ed7e91f1'; ops uuid := '1d167d9d-6df0-4bb8-8584-a1b6ebc43f0e'; n int;
begin
  insert into _p_res values ('charge master seeded (15 charges)', (select count(*) from public.cfs_charges where tenant_id = t) = 15, '');
  insert into _p_res values ('exactly Weighment, Risk recovery, Fuel and congestion are mandatory', (select string_agg(code, ',' order by code) from public.cfs_charges where mandatory) = 'fuel_congestion,risk_recovery,weighment', '');
  insert into _p_res values ('every charge is SAC 996711 at 18%', (select bool_and(sac = '996711' and gst_rate = 18) from public.cfs_charges), '');
  insert into _p_res values ('every charge code that tariffs already use has a master row', not exists (select 1 from public.cfs_tariff_addons a where not exists (select 1 from public.cfs_charges c where c.code = a.code) and a.code not in ('size45_pct', 'storage_mult_2x', 'storage_mult_3x')), '');
  perform pg_temp.as_user(ops); set local role authenticated;
  select count(*) into n from public.cfs_charges; insert into _p_res values ('operations without a money tick cannot read the charge master', n = 0, n::text);
  reset role;
end $$;
do $$
declare t uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; adm uuid := '4d502a85-6b6e-42d2-86a8-42bfda6f7e70'; ops uuid := '1d167d9d-6df0-4bb8-8584-a1b6ebc43f0e'; j uuid; c uuid; cu uuid; inv uuid; vd uuid; b uuid; n int; inv_json jsonb; lines_ok jsonb;
begin
  select id into cu from public.cfs_customers where tenant_id = t and gstin is not null limit 1;
  select id into vd from public.cfs_vendors where tenant_id = t limit 1;
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_name, bl_no, eta, status, delivery_type) values (t, 'MSWC', 'TEST PROOF', 'TESTBL4', current_date, 'draft', 'loaded') returning id into j;
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, cfs_in_date) values (t, j, 'TEST4444444', '20GP', current_date) returning id into c;
  inv_json := jsonb_build_object('partner_code', 'MSWC', 'invoice_no', 'TEST-PROOF-INV', 'job_order_id', j, 'customer_id', cu, 'customer_name', 'TYPED BY HAND', 'customer_gstin', 'TYPEDGSTIN', 'gst_mode', 'intra', 'place_of_supply', 'Maharashtra (27)', 'cha_name', 'TEST CHA', 'consignee_name', 'TEST CONSIGNEE', 'vessel', 'TEST VESSEL', 'igm_no', '1211990', 'igm_date', '2026-09-15');
  lines_ok := jsonb_build_array(
    jsonb_build_object('charge_code', 'handling', 'description', 'IMPORT HANDLING', 'qty', 2, 'rate', 9500),
    jsonb_build_object('charge_code', 'weighment', 'description', 'WEIGHMENT', 'qty', 2, 'rate', 800),
    jsonb_build_object('charge_code', 'risk_recovery', 'description', 'RISK', 'qty', 2, 'rate', 200),
    jsonb_build_object('charge_code', 'fuel_congestion', 'description', 'FUEL', 'qty', 2, 'rate', 1000));
  perform pg_temp.as_user(adm);
  perform pg_temp.expect_fail('billing party not in the customer master refused', format('select public.cfs_save_invoice(%L::jsonb, %L::jsonb)', (inv_json || jsonb_build_object('customer_id', gen_random_uuid()))::text, lines_ok::text), 'customer master');
  perform pg_temp.expect_fail('invoice without a mandatory charge refused', format('select public.cfs_save_invoice(%L::jsonb, %L::jsonb)', inv_json::text, jsonb_build_array(lines_ok->0, lines_ok->1)::text), 'mandatory');
  perform pg_temp.expect_ok('invoice with all mandatory charges saved as draft', format('select public.cfs_save_invoice(%L::jsonb, %L::jsonb, %L::jsonb)', inv_json::text, lines_ok::text,
    jsonb_build_array(jsonb_build_object('container_id', c, 'container_no', 'TEST4444444', 'size', '20GP', 'cargo', 'GEN', 'scan_type', 'NA', 'examine', '25', 'weight', 27100, 'gate_in', '2026-10-09', 'storage_from', '2026-10-09', 'storage_to', '2026-10-22', 'total_days', 14, 'storage_charges', 0))::text));
  select id into inv from public.cfs_invoices where invoice_no = 'TEST-PROOF-INV';
  insert into _p_res values ('totals worked out on the server: 23000 + 4140 GST = 27140', (select subtotal = 23000 and cgst = 2070 and sgst = 2070 and total = 27140 from public.cfs_invoices where id = inv), '');
  insert into _p_res values ('billing party details come from the master, not from what was typed', (select customer_name <> 'TYPED BY HAND' and customer_gstin is distinct from 'TYPEDGSTIN' and customer_id = cu from public.cfs_invoices where id = inv), '');
  insert into _p_res values ('invoice keeps CHA, consignee, vessel, IGM', (select cha_name = 'TEST CHA' and consignee_name = 'TEST CONSIGNEE' and vessel = 'TEST VESSEL' and igm_no = '1211990' and igm_date = date '2026-09-15' from public.cfs_invoices where id = inv), '');
  insert into _p_res values ('four service lines and one container row saved', (select count(*) from public.cfs_invoice_lines where invoice_id = inv) = 4 and (select count(*) from public.cfs_invoice_containers where invoice_id = inv) = 1, '');
  perform pg_temp.expect_ok('Accounts-style issue of the draft', format('select public.cfs_issue_invoice(%L)', inv));
  perform pg_temp.expect_fail('issued invoice: line change refused', format('update public.cfs_invoice_lines set rate = 1 where invoice_id = %L', inv), 'frozen');
  perform pg_temp.expect_fail('issued invoice: container table change refused', format('update public.cfs_invoice_containers set weight = 1 where invoice_id = %L', inv), 'frozen');
  perform pg_temp.expect_fail('issued invoice: billing party change refused', format('update public.cfs_invoices set customer_name = %L where id = %L', 'Other', inv), 'issued');
  -- FJ9 happens in 0411's proof
end $$;
do $$
declare t uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; adm uuid := '4d502a85-6b6e-42d2-86a8-42bfda6f7e70'; j uuid; c uuid; vd uuid; b uuid; ch uuid; bj jsonb; bl jsonb;
begin
  select id into vd from public.cfs_vendors where tenant_id = t limit 1;
  select id into ch from public.cfs_charges where tenant_id = t and code = 'handling';
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_name, bl_no, eta, status) values (t, 'MSWC', 'TEST PROOF', 'TESTBL5', current_date, 'draft') returning id into j;
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size) values (t, j, 'TEST5555555', '20GP') returning id into c;
  bj := jsonb_build_object('bill_no', 'TEST-VB-1', 'bill_date', '2026-11-07', 'vendor_id', vd, 'vendor_name', 'TEST VENDOR', 'job_order_id', j, 'gst_mode', 'intra');
  bl := jsonb_build_array(jsonb_build_object('charge_id', ch, 'charge_code', 'handling', 'description', 'Transportation/Handling Charges', 'container_id', c, 'container_no', 'TEST5555555', 'qty', 5, 'rate', 5520, 'gst_rate', 18),
                          jsonb_build_object('description', 'Weighment Charges', 'qty', 5, 'rate', 230, 'gst_rate', 18));
  perform pg_temp.as_user(adm);
  perform pg_temp.expect_ok('bill with lines saved', format('select public.cfs_save_bill(%L::jsonb, %L::jsonb)', bj::text, bl::text));
  select id into b from public.cfs_bills where bill_no = 'TEST-VB-1';
  insert into _p_res values ('bill totals: 28750 + 5175 GST = 33925', (select subtotal = 28750 and gst = 5175 and total = 33925 and cgst = 2587.5 and sgst = 2587.5 and igst = 0 from public.cfs_bills where id = b), '');
  insert into _p_res values ('bill keeps vendor bill number, date and job order link', (select bill_no = 'TEST-VB-1' and bill_date = date '2026-11-07' and job_order_id = j from public.cfs_bills where id = b), '');
  insert into _p_res values ('two lines, container linked on the first', (select count(*) = 2 and count(container_id) = 1 from public.cfs_bill_lines where bill_id = b), '');
  perform pg_temp.expect_ok('IGST bill', format('select public.cfs_save_bill(%L::jsonb, %L::jsonb)', (bj || jsonb_build_object('bill_no', 'TEST-VB-2', 'gst_mode', 'inter'))::text, bl::text));
  insert into _p_res values ('IGST bill puts all GST in IGST', (select igst = 5175 and cgst = 0 and sgst = 0 from public.cfs_bills where bill_no = 'TEST-VB-2'), '');
  perform pg_temp.expect_fail('bill without vendor bill number refused', format('select public.cfs_save_bill(%L::jsonb, %L::jsonb)', (bj || jsonb_build_object('bill_no', ''))::text, bl::text), 'bill number');
  perform pg_temp.expect_fail('bill with no lines refused', format('select public.cfs_save_bill(%L::jsonb, %L::jsonb)', bj::text, '[]'), 'no lines');
  update public.cfs_bills set paid_amount = 10 where id = b;
  perform pg_temp.expect_fail('a bill with a payment cannot be re-saved', format('select public.cfs_save_bill(%L::jsonb, %L::jsonb)', (bj || jsonb_build_object('id', b))::text, bl::text), 'payment');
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
