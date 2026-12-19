-- 1360  Kinetic NVOCC bookings run on the RKS booking (Ameya, 18 Dec: "nvocc bookings will be like forwarding too
-- but with nvocc details added ... just like rks but for nvocc").
--
-- An NVOCC booking is now an ff_shipments row (the RKS booking: list, form, booking page, lifecycle, invoicing, documents,
-- hold, reuse) with nvocc = true. Its NVOCC record in bookings (boxes, CRO, BL, DO, D&D, M&R, settlement all hang off
-- bookings.id) is kept as a linked twin: ff_shipments.nvocc_booking_id. The booking page edits the ff row; this file copies
-- every change of a shared field one way, ff_shipments -> bookings, so the NVOCC screens and formats read the same values.
--
-- What it does, Kinetic only (RKS and Fedrex can never set nvocc):
--   1. ff_shipments: nvocc, nvocc_booking_id (unique, deferred FK to bookings), principal, free_days_origin, free_days_dest.
--   2. assign_ff_ref: an NVOCC row takes the next KLNVO number (the NVOCC series) in place of a KLF number.
--   3. kl_nvocc_guard (before): NVOCC is Kinetic, Sea FCL, Import or Export; the flag and the link never change.
--   4. kl_nvocc_twin (after): makes the bookings twin on insert, copies changed shared fields on update, and copies hold.
--   5. booking_containers -> ff_containers: a box allocated from the fleet fills the booking's container row (number, seal,
--      VGM); taking a box off empties the number again. On an NVOCC booking nobody types a box number by hand.
--   6. Release lock: on an NVOCC booking, documents and the DO stay locked until a Tax Invoice is paid and none is unpaid,
--      counting invoices on either record, unless an Admin overrides with a reason (release_blocked_reason).
--   7. auto_credit_hold_before skips while the twin is written (the RKS booking carries the credit hold, as on RKS).
-- Undo: 1360_undo.sql (puts the three shared functions back word for word and drops the rest; run 1361_undo first).

-- 1 ── columns ──────────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.ff_shipments add column if not exists nvocc boolean not null default false;
alter table public.ff_shipments add column if not exists nvocc_booking_id uuid;
alter table public.ff_shipments add column if not exists principal text;
alter table public.ff_shipments add column if not exists free_days_origin integer;
alter table public.ff_shipments add column if not exists free_days_dest integer;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ff_shipments_nvocc_booking_fk') then
    alter table public.ff_shipments add constraint ff_shipments_nvocc_booking_fk foreign key (nvocc_booking_id)
      references public.bookings(id) on delete restrict deferrable initially deferred;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ff_shipments_nvocc_booking_uq') then
    alter table public.ff_shipments add constraint ff_shipments_nvocc_booking_uq unique (nvocc_booking_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ff_shipments_free_days_chk') then
    alter table public.ff_shipments add constraint ff_shipments_free_days_chk
      check ((free_days_origin is null or free_days_origin between 0 and 365) and (free_days_dest is null or free_days_dest between 0 and 365));
  end if;
end $$;
create index if not exists ff_shipments_nvocc_idx on public.ff_shipments (tenant_id) where nvocc;
comment on column public.ff_shipments.nvocc is '1360: a Kinetic NVOCC booking on the RKS booking screens. Its NVOCC record is bookings(nvocc_booking_id).';
comment on column public.ff_shipments.nvocc_booking_id is '1360: the linked bookings row (boxes, CRO, BL, DO, D&D). Set once on insert, never changed.';
comment on column public.ff_shipments.principal is '1360: NVOCC principal (the line whose boxes and BL are used). Copied to bookings.principal.';
comment on column public.ff_shipments.free_days_origin is '1360: NVOCC free days at origin (default 5). Copied to bookings.free_days_origin.';
comment on column public.ff_shipments.free_days_dest is '1360: NVOCC free days at destination (default 14). Copied to bookings.free_days_dest.';

-- a number typed as text ('12', '1,250.5 kg') as numeric, or null when it is not one
create or replace function public.kl_num(p text) returns numeric
language plpgsql immutable set search_path to 'public' as $$
begin
  return nullif(regexp_replace(coalesce(p, ''), '[^0-9.]', '', 'g'), '')::numeric;
exception when others then return null;
end $$;

-- 2 ── NVOCC numbers (the live assign_ff_ref with one branch added at the top) ─────────────────────────────────────────
create or replace function public.assign_ff_ref()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_fy text := public.fy_code(); v_ref text; n int; v_pre text;
begin
  if new.parent_id is not null then return new; end if;
  -- 1360: a Kinetic NVOCC booking keeps the NVOCC series (KLNVO), never a KLF number
  if coalesce(new.nvocc, false) then
    if tg_op = 'UPDATE' then
      if new.ref is distinct from old.ref and old.ref ~ '^KLNVO\d{10}$' then raise exception 'A booking number never changes.' using errcode = 'restrict_violation'; end if;
      return new;
    end if;
    if coalesce(new.ref, '') !~ '^KLNVO\d{10}$' then new.ref := public.kl_next_no('KLNVO'); end if;
    return new;
  end if;
  select coalesce(nullif(trim(cs.ff_booking_series), ''), case when t.name ilike 'rks%' then 'RKSF' else 'KLF' end)
    into v_pre from public.tenants t left join public.company_settings cs on cs.tenant_id = t.id where t.id = new.tenant_id;
  if v_pre is null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.ref is distinct from old.ref and old.ref ~ ('^' || v_pre || '\d{10}$') then raise exception 'A booking number never changes.' using errcode = 'restrict_violation'; end if;
    return new;
  end if;
  loop
    n := public.next_document_number('ff_shipment', v_fy);
    v_ref := v_pre || v_fy || lpad(n::text, 6, '0');
    exit when not exists (select 1 from public.ff_shipments where tenant_id = new.tenant_id and ref = v_ref);
  end loop;
  new.ref := v_ref;
  return new;
end $function$;

-- 3 ── guard ────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.kl_nvocc_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'UPDATE' then
    if (new.nvocc is distinct from old.nvocc or new.nvocc_booking_id is distinct from old.nvocc_booking_id)
       and coalesce(current_setting('app.kl_twin', true), '') <> '1' then
      raise exception 'A booking cannot be switched between NVOCC and forwarding. Make a new booking instead.' using errcode = 'restrict_violation';
    end if;
    if not new.nvocc then return new; end if;
    if new.mode is distinct from 'Sea FCL' then raise exception 'An NVOCC booking is always Sea FCL.' using errcode = 'check_violation'; end if;
    if new.booking_type is null then raise exception 'Choose Import or Export.' using errcode = 'check_violation'; end if;
    return new;
  end if;
  if not coalesce(new.nvocc, false) then
    if new.nvocc_booking_id is not null then raise exception 'Only an NVOCC booking links to an NVOCC record.' using errcode = 'check_violation'; end if;
    return new;
  end if;
  if not public.kl_tenant(new.tenant_id) then raise exception 'NVOCC bookings are only for Kinetic Line.' using errcode = 'restrict_violation'; end if;
  if new.parent_id is not null or coalesce(new.is_consol_parent, false) then raise exception 'An NVOCC booking cannot be a consolidation.' using errcode = 'check_violation'; end if;
  if new.mode is distinct from 'Sea FCL' then raise exception 'An NVOCC booking is always Sea FCL.' using errcode = 'check_violation'; end if;
  if new.booking_type is null then raise exception 'Choose Import or Export.' using errcode = 'check_violation'; end if;
  new.free_days_origin := coalesce(new.free_days_origin, 5);
  new.free_days_dest := coalesce(new.free_days_dest, 14);
  new.principal := coalesce(nullif(btrim(new.principal), ''), 'Kinetic Line');
  if new.nvocc_booking_id is null then new.nvocc_booking_id := gen_random_uuid(); end if;
  return new;
end $$;
drop trigger if exists a00_kl_nvocc_guard on public.ff_shipments;
create trigger a00_kl_nvocc_guard before insert or update on public.ff_shipments for each row execute function public.kl_nvocc_guard();

-- 4 ── the twin ─────────────────────────────────────────────────────────────────────────────────────────────────────────
-- The bookings values an ff row stands for. Only these columns are ever written to the twin by this file.
create or replace function public.kl_nvocc_twin_values(f public.ff_shipments) returns jsonb
language sql stable set search_path to 'public' as $$
  select jsonb_build_object(
    'booking_ref', f.ref,
    'direction', f.booking_type,
    'booking_party_id', f.booking_party_id::text,
    'booking_party_name', f.customer_name,
    'principal', f.principal,
    'shipper', f.shipper, 'consignee', f.consignee, 'notify_party', f.notify_party,
    'origin_agent_id', case when f.booking_type = 'Import' then f.agent_ref::text end,
    'destination_agent_id', case when f.booking_type = 'Export' then f.agent_ref::text end,
    'pod_agent_id', case when f.booking_type = 'Export' then f.agent_ref end,
    'transshipment_agent', f.transshipment_agent,
    'free_days_origin', coalesce(f.free_days_origin, 5),
    'free_days_dest', coalesce(f.free_days_dest, 14)) || jsonb_build_object( -- two calls: one takes at most 100 arguments
    'vessel_id', f.vessel_id::text, 'vessel_name', f.vessel_name, 'voyage_no', f.voyage_no,
    'port_of_receipt', f.origin, 'pol', coalesce(nullif(f.port_of_loading, ''), f.origin), 'pod', f.destination,
    'final_place_of_discharge', f.fpod,
    'etd', coalesce(f.pol_etd, f.etd), 'eta', coalesce(f.pod_eta, f.eta),
    'freight_terms', case when coalesce(f.hbl_freight_terms, f.freight_terms) in ('Prepaid', 'Collect') then coalesce(f.hbl_freight_terms, f.freight_terms) end,
    'terminal', f.terminal, 'mbl_no', f.mbl_no, 'mbl_date', f.mbl_date, 'hbl_no', f.hbl_no, 'hbl_date', f.hbl_date,
    'planned_gate_open', f.planned_gate_open, 'planned_gate_close', f.planned_gate_close, 'planned_si_cutoff', f.planned_si_cutoff,
    'planned_vgm_cutoff', f.planned_vgm_cutoff, 'planned_cy_cutoff', f.planned_cy_cutoff,
    'container_type', f.container_type, 'number_of_containers', f.number_of_containers, 'size_of_container', f.size_of_container,
    'container_qty', coalesce(nullif(substring(coalesce(f.number_of_containers, '') from '\d+'), '')::int, 0),
    'commodity', f.commodity, 'hs_code', f.hs_code,
    'packages', coalesce(trunc(public.kl_num(f.packages))::int, 0),
    'package_type', f.package_type,
    'gross_weight_kg', coalesce(public.kl_num(f.gross_weight_kg), 0),
    'net_weight_kg', f.net_weight_kg, 'measurement_m3', f.volume_m3,
    'hazmat_status', coalesce(f.hazmat_status, 'Non-Haz'),
    'hazmat_details', coalesce(f.hazmat_details, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('unNo', f.un_number, 'imoClass', f.imo_class)),
    'msds_path', f.msds_path,
    'shipping_line', f.line_name,
    'customer_reference', f.customer_reference,
    'igm_no', f.igm_no, 'igm_date', f.igm_date, 'item_number', f.igm_item_no,
    'cha_id', f.cha_id, 'cfs', f.cfs_name,
    'is_test', coalesce(f.is_test, false), 'sales_owner_id', f.sales_owner_id)
$$;

create or replace function public.kl_nvocc_twin() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  v_new jsonb; v_old jsonb; v_patch jsonb := '{}'::jsonb; k text; v_cols text; v_sets text;
  v_hold boolean; v_was boolean; b public.bookings%rowtype;
begin
  if not new.nvocc or new.parent_id is not null or new.nvocc_booking_id is null then return null; end if;
  if coalesce(current_setting('app.kl_twin', true), '') = '1' then return null; end if;
  v_new := public.kl_nvocc_twin_values(new);
  perform set_config('app.kl_twin', '1', true);
  if tg_op = 'INSERT' then
    v_new := v_new || jsonb_build_object('id', new.nvocc_booking_id, 'tenant_id', new.tenant_id, 'module', 'nvocc',
      'booking_date', (coalesce(new.created_at, now()) at time zone 'Asia/Kolkata')::date, 'workflow_status', 'Booked');
    select string_agg(format('%I', x), ', ') into v_cols from jsonb_object_keys(v_new) x;
    execute format('insert into public.bookings (%s) select %s from jsonb_populate_record(null::public.bookings, $1)', v_cols, v_cols) using v_new;
  else
    v_old := public.kl_nvocc_twin_values(old);
    for k in select jsonb_object_keys(v_new) loop
      if (v_new -> k) is distinct from (v_old -> k) then v_patch := v_patch || jsonb_build_object(k, v_new -> k); end if;
    end loop;
    if v_patch <> '{}'::jsonb then
      select string_agg(format('%I = r.%I', x, x), ', ') into v_sets from jsonb_object_keys(v_patch) x;
      execute format('update public.bookings b set %s from jsonb_populate_record(null::public.bookings, $1) r where b.id = $2', v_sets) using v_patch, new.nvocc_booking_id;
    end if;
    -- hold: the RKS hold (or a credit hold) holds the NVOCC record too, and resuming resumes it
    v_hold := coalesce(new.on_hold, false) or coalesce(new.credit_hold, false);
    v_was := coalesce(old.on_hold, false) or coalesce(old.credit_hold, false);
    if v_hold is distinct from v_was then
      select * into b from public.bookings where id = new.nvocc_booking_id;
      if v_hold and b.workflow_status is distinct from 'Hold' then
        update public.bookings set workflow_status = 'Hold',
          hold_reason = coalesce(nullif(btrim(new.hold_reason), ''), case when new.credit_hold then 'Credit hold' else 'On hold' end),
          held_by = coalesce((select name from public.profiles where id = auth.uid()), 'System')
         where id = new.nvocc_booking_id;
      elsif not v_hold and b.workflow_status = 'Hold' then
        update public.bookings set workflow_status = coalesce(b.held_from_status, 'Booked') where id = new.nvocc_booking_id;
      end if;
    end if;
  end if;
  perform set_config('app.kl_twin', '', true);
  return null;
exception when others then
  perform set_config('app.kl_twin', '', true);
  raise;
end $$;
drop trigger if exists zz_kl_nvocc_twin on public.ff_shipments;
create trigger zz_kl_nvocc_twin after insert or update on public.ff_shipments for each row execute function public.kl_nvocc_twin();

-- 7 ── no second credit hold on the twin (the live function with one line added) ───────────────────────────────────────
create or replace function public.auto_credit_hold_before()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare cp record;
begin
  if coalesce(new.is_test, false) then return new; end if;
  if coalesce(current_setting('app.kl_twin', true), '') = '1' then return new; end if; -- 1360: the RKS booking carries the credit hold
  if tg_table_name = 'ff_shipments' then
    if coalesce(new.credit_hold, false) then return new; end if;
  end if;
  select * into cp from public.credit_position(public.try_uuid(new.booking_party_id::text), new.tenant_id);
  if not coalesce(cp.over_limit, false) then return new; end if;
  if tg_table_name = 'bookings' then
    new.workflow_status := 'Hold';
  else
    new.credit_hold := true;
    new.workflow_status := 'On Hold';
  end if;
  perform set_config('app.credit_hold_new', new.id::text, true);
  return new;
end $function$;

-- 5 ── boxes from the fleet fill the RKS container rows ─────────────────────────────────────────────────────────────────
-- 20GP / 40HC / 40RF ... -> the same group the fleet uses (kl_size_group: REF/RH -> RF, HD/blank -> GP); HC counts as GP
create or replace function public.kl_type_group(p text) returns text
language sql immutable set search_path to 'public' as $$
  select coalesce(substring(upper(coalesce(p, '')) from '^\d+'), '') ||
         case substring(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) from '^\d+([A-Z]+)')
           when 'RF' then 'RF' when 'RE' then 'RF' when 'RH' then 'RF' when 'REF' then 'RF'
           when 'OT' then 'OT' when 'FR' then 'FR' when 'TK' then 'TK' when 'PL' then 'FR' else 'GP' end
$$;

create or replace function public.kl_nvocc_box_sync() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_ff uuid; v_type text; v_no text; v_row uuid; v_grp text;
begin
  select f.id, f.container_type into v_ff, v_type from public.ff_shipments f where f.nvocc_booking_id = new.booking_id;
  if v_ff is null then return null; end if;
  select c.container_no into v_no from public.containers c where c.id = new.container_id;
  if v_no is null then return null; end if;
  v_grp := public.kl_type_group(new.size_group);
  perform set_config('app.kl_box_sync', '1', true);
  if new.released_at is null then
    select id into v_row from public.ff_containers where ff_shipment_id = v_ff and upper(container_no) = upper(v_no) limit 1;
    if v_row is null then
      select id into v_row from public.ff_containers
       where ff_shipment_id = v_ff and container_no is null and (size_type is null or public.kl_type_group(size_type) = v_grp)
       order by (size_type is null), created_at, id limit 1;
      if v_row is null then
        insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, size_type, seal_no, vgm_kg)
        values (new.tenant_id, v_ff, v_no, case when public.kl_type_group(v_type) = v_grp then v_type else new.size_group end, new.seal_no, new.vgm_kg);
      else
        update public.ff_containers set container_no = v_no, seal_no = coalesce(new.seal_no, seal_no), vgm_kg = coalesce(new.vgm_kg, vgm_kg),
          size_type = coalesce(size_type, case when public.kl_type_group(v_type) = v_grp then v_type else new.size_group end)
         where id = v_row;
      end if;
    else
      update public.ff_containers set seal_no = new.seal_no, vgm_kg = coalesce(new.vgm_kg, vgm_kg)
       where id = v_row and (seal_no is distinct from new.seal_no or (new.vgm_kg is not null and vgm_kg is distinct from new.vgm_kg));
    end if;
  elsif new.release_reason in ('unallocated', 'swapped') and (tg_op = 'INSERT' or old.released_at is null) then
    update public.ff_containers set container_no = null where ff_shipment_id = v_ff and upper(container_no) = upper(v_no);
  end if;
  perform set_config('app.kl_box_sync', '', true);
  return null;
exception when others then
  perform set_config('app.kl_box_sync', '', true);
  raise;
end $$;
drop trigger if exists zz_kl_nvocc_box_sync on public.booking_containers;
create trigger zz_kl_nvocc_box_sync after insert or update on public.booking_containers for each row execute function public.kl_nvocc_box_sync();

create or replace function public.kl_nvocc_box_only() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_ff uuid := coalesce(new.ff_shipment_id, old.ff_shipment_id);
begin
  if coalesce(current_setting('app.kl_box_sync', true), '') = '1' then return coalesce(new, old); end if;
  if not exists (select 1 from public.ff_shipments f where f.id = v_ff and f.nvocc) then return coalesce(new, old); end if;
  if (tg_op = 'INSERT' and new.container_no is not null)
     or (tg_op = 'UPDATE' and new.container_no is distinct from old.container_no)
     or (tg_op = 'DELETE' and old.container_no is not null) then
    raise exception 'On an NVOCC booking the box numbers come from the Kinetic fleet. Allocate or take off boxes under Boxes and CRO.' using errcode = 'restrict_violation';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists a01_kl_nvocc_box_only on public.ff_containers;
create trigger a01_kl_nvocc_box_only before insert or update or delete on public.ff_containers for each row execute function public.kl_nvocc_box_only();

-- 6 ── release lock (the live functions, with the NVOCC pair added) ─────────────────────────────────────────────────────
create or replace function public.unpaid_release_invoices(p_booking uuid, p_ff uuid)
 returns table(id uuid, erp_ref text, zoho_invoice_number text, total numeric, currency text)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select i.id, i.erp_ref, i.zoho_invoice_number, i.grand_total, i.currency from public.invoices i
   where i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice'
     and coalesce(i.status, '') not in ('Cancelled', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid'
     and ((p_booking is not null and i.booking_id = p_booking) or (p_ff is not null and i.ff_shipment_id = p_ff)
          -- 1360: an NVOCC booking counts the invoices on both its records
          or (p_booking is not null and i.ff_shipment_id = (select f.id from public.ff_shipments f where f.nvocc_booking_id = p_booking))
          or (p_ff is not null and i.booking_id = (select f.nvocc_booking_id from public.ff_shipments f where f.id = p_ff and f.nvocc)))
$function$;

create or replace function public.release_blocked_reason(p_booking uuid, p_ff uuid)
 returns text
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare n integer; v_b uuid := p_booking; v_f uuid := p_ff; v_nv boolean := false;
begin
  -- 1360: an NVOCC booking is one job on two records (ff_shipments and its bookings twin)
  if v_f is not null then
    select f.nvocc_booking_id into v_b from public.ff_shipments f where f.id = v_f and f.nvocc;
    if v_b is not null then v_nv := true; else v_b := p_booking; end if;
  elsif v_b is not null then
    select f.id into v_f from public.ff_shipments f where f.nvocc_booking_id = v_b;
    v_nv := v_f is not null;
  end if;
  if exists (select 1 from public.release_overrides o where o.tenant_id = public.auth_tenant_id()
              and ((v_b is not null and o.booking_id = v_b) or (v_f is not null and o.ff_shipment_id = v_f))) then
    return null;
  end if;
  select count(*) into n from public.unpaid_release_invoices(v_b, v_f);
  if n > 0 then return n || ' invoice(s) are not paid in Zoho yet. Documents and the Delivery Order are released after payment; only an Admin can override, with a reason.'; end if;
  if v_nv and not exists (select 1 from public.invoices i
      where i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice'
        and coalesce(i.status, '') <> 'Cancelled' and (i.status = 'Paid' or i.paid_at is not null or i.zoho_status = 'Paid')
        and (i.booking_id = v_b or i.ff_shipment_id = v_f)) then
    return 'No Tax Invoice on this booking is paid yet. Documents and the Delivery Order are released after payment; only an Admin can override, with a reason.';
  end if;
  return null;
end $function$;

-- ---------------------------------------------------------------------------
-- Detention and M&R lines: an invoice raised on the NVOCC booking page sits on the ff_shipments record, so the
-- line links its bill or repair job through the twin booking (the same rule as before, one record further).
-- ---------------------------------------------------------------------------
create or replace function public.kl_invoice_booking(p_invoice uuid) returns uuid
language sql stable security definer set search_path to 'public' as $$
  select coalesce(x.booking_id, (select f.nvocc_booking_id from public.ff_shipments f where f.id = x.ff_shipment_id and f.nvocc))
    from public.invoices x where x.id = p_invoice
$$;
revoke all on function public.kl_invoice_booking(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.kl_link_detention_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i record; v_box text; v_b uuid;
begin
  if new.particulars is null or new.particulars not ilike 'Detention %' then return new; end if;
  select x.id, x.tenant_id, x.booking_id, x.type, x.status into i from public.invoices x where x.id = new.invoice_id;
  if not found then return new; end if;
  v_b := public.kl_invoice_booking(i.id);
  if v_b is null or i.type <> 'AR' or not public.kl_tenant(i.tenant_id) then return new; end if;
  v_box := upper(substring(new.particulars from '([A-Za-z]{4}\s?[0-9]{6}\s?[0-9])'));
  if v_box is null then return new; end if;
  v_box := regexp_replace(v_box, '\s', '', 'g');
  update public.dnd_billing d set invoice_id = i.id, status = 'invoiced'
   where d.booking_id = v_b and d.status = 'draft' and d.invoice_id is null
     and d.container_id in (select c.id from public.containers c where upper(regexp_replace(c.container_no, '\s', '', 'g')) = v_box);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.kl_link_mnr_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i record; v_no text; v_b uuid;
begin
  if new.particulars is null or new.particulars not ilike 'M&R MR-%' then return new; end if;
  select x.id, x.tenant_id, x.booking_id, x.type into i from public.invoices x where x.id = new.invoice_id;
  if not found then return new; end if;
  v_b := public.kl_invoice_booking(i.id);
  if v_b is null or i.type <> 'AR' or not public.kl_tenant(i.tenant_id) then return new; end if;
  v_no := upper(substring(new.particulars from '(MR-[0-9]+)'));
  update public.mnr_estimates set recovery_invoice_id = i.id
   where tenant_id = i.tenant_id and job_no = v_no and returned_on_booking_id = v_b and stage = 'to_recover' and recovery_invoice_id is null;
  return new;
end $function$;
