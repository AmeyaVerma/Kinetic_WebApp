-- 0260: K9 NVOCC go-live features (Kinetic). NOT APPLIED: waits for Ameya's own yes.
-- Applied (when approved) through execute_sql as one begin; ... commit; transaction, because apply_migration crashes the connector.
--  1. Reefer: humidity, genset needed, pre-trip inspection done (temperature and ventilation already exist and stay required).
--  2. Shipping bill: LEO date and port code (shipping bill number and date already exist).
--  3. Rolled cargo: booking_rolls history + nvocc_roll_cargo() shifts ETD / ETA with a reason and keeps every roll.
--  4. VGM per container (booking_vgm): weight, method, who declared it, when. booking_issue_problem() now refuses a BL until every container has a VGM.
--  5. Manifest filing status per BL (tracking only): kind, reference, date, filed by, status.
--  6. Sanctions / restricted-party check: parties get a check status; restricted_lanes lists lanes needing extra care;
--     a booking whose party or lane is flagged cannot be confirmed until an Admin approves a 'sanctions_check' approval (raised once).
-- Release with dues outstanding already needs an Admin override (release_blocked_reason / override_release, migration 0131): unchanged.
-- Touches only: bookings (new nullable columns), bls (new nullable columns), parties (new columns with defaults), new tables, and booking_issue_problem.
-- Freight FWD / RKS tables are not touched.

-- the approvals table has a closed list of request types: add 'sanctions_check'
alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array['bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request','booking_field_edit','ff_field_edit','party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real','hs_code_addition','document_request','amendment_request','master_change','mark_as_paid','document_fee_change','quotation_margin','vendor_bill_variance','discount','invoice_release','identity_change','hazardous_cargo','booking_delete','booking_resume','booking_reuse','agent_charges','soa_reopen','soa_no_carry','invoice_note','detention_waiver_early','do_release','booking_change','master_addition','invoice_identity','booking_close','booking_reopen','sanctions_check']));

alter table public.bookings add column if not exists reefer_humidity_pct numeric;
alter table public.bookings add column if not exists reefer_genset boolean not null default false;
alter table public.bookings add column if not exists reefer_pretrip_done boolean not null default false;
alter table public.bookings add column if not exists leo_date date;
alter table public.bookings add column if not exists sb_port_code text;
alter table public.bookings add column if not exists rolled_count integer not null default 0;

alter table public.bls add column if not exists manifest_kind text;
alter table public.bls add column if not exists manifest_ref text;
alter table public.bls add column if not exists manifest_date date;
alter table public.bls add column if not exists manifest_filed_by text;
alter table public.bls add column if not exists manifest_status text;

alter table public.parties add column if not exists sanctions_status text not null default 'Not checked';
alter table public.parties add column if not exists sanctions_checked_at timestamptz;
alter table public.parties add column if not exists sanctions_note text;

-- 3. rolled cargo history
create table if not exists public.booking_rolls (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  booking_id uuid not null references public.bookings(id),
  reason text not null,
  old_etd timestamptz, new_etd timestamptz,
  old_eta timestamptz, new_eta timestamptz,
  rolled_by text,
  rolled_at timestamptz not null default now()
);
alter table public.booking_rolls enable row level security;
drop policy if exists "staff read booking_rolls" on public.booking_rolls;
create policy "staff read booking_rolls" on public.booking_rolls for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));

create or replace function public.nvocc_roll_cargo(p_booking uuid, p_reason text, p_new_etd timestamptz, p_new_eta timestamptz) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; v_me text;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Ops, Documentation or an Admin can record a rolled cargo.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required for a rolled cargo.' using errcode = 'restrict_violation'; end if;
  if p_new_etd is null and p_new_eta is null then raise exception 'Give the new ETD or the new ETA.' using errcode = 'restrict_violation'; end if;
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'Booking not found.'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.booking_rolls (tenant_id, booking_id, reason, old_etd, new_etd, old_eta, new_eta, rolled_by)
  values (b.tenant_id, b.id, trim(p_reason), b.etd, coalesce(p_new_etd, b.etd), b.eta, coalesce(p_new_eta, b.eta), coalesce(v_me, 'Staff'));
  update public.bookings set etd = coalesce(p_new_etd, etd), eta = coalesce(p_new_eta, eta), rolled_count = rolled_count + 1 where id = b.id;
end $$;
grant execute on function public.nvocc_roll_cargo(uuid, text, timestamptz, timestamptz) to authenticated;

-- 4. VGM per container
create table if not exists public.booking_vgm (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id(),
  booking_id uuid not null references public.bookings(id),
  container_no text not null,
  weight_kg numeric not null check (weight_kg > 0),
  method text not null check (method in ('Method 1 (weighed)', 'Method 2 (calculated)')),
  declared_by text not null,
  declared_at timestamptz not null default now(),
  unique (booking_id, container_no)
);
alter table public.booking_vgm enable row level security;
drop policy if exists "staff read booking_vgm" on public.booking_vgm;
create policy "staff read booking_vgm" on public.booking_vgm for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
drop policy if exists "ops write booking_vgm" on public.booking_vgm;
create policy "ops write booking_vgm" on public.booking_vgm for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'ops', 'documentation'))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'ops', 'documentation'));

-- numbered containers on a booking that still have no VGM (null when none are missing)
create or replace function public.booking_vgm_missing(p_booking uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; v_nos text[]; v_miss text[];
begin
  select * into b from public.bookings where id = p_booking;
  if not found then return null; end if;
  select array_agg(upper(replace(trim(e ->> 'containerNo'), ' ', ''))) into v_nos
    from jsonb_array_elements(coalesce(b.container_details, '[]'::jsonb)) e where coalesce(trim(e ->> 'containerNo'), '') <> '';
  if v_nos is null then return 'Add the container numbers and declare the VGM for each before the BL is issued.'; end if;
  select array_agg(n) into v_miss from unnest(v_nos) n
   where not exists (select 1 from public.booking_vgm v where v.booking_id = b.id and upper(replace(v.container_no, ' ', '')) = n);
  if v_miss is not null then return 'VGM is missing for ' || array_to_string(v_miss, ', ') || '. A BL cannot be issued without it.'; end if;
  return null;
end $$;

-- booking_issue_problem: same as before, plus the VGM rule on the BL
create or replace function public.booking_issue_problem(p_booking uuid, p_for text)
 returns text language plpgsql stable security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype; v_h jsonb; v_rel text; v_vgm text;
begin
  select * into b from public.bookings where id = p_booking;
  if not found then return null; end if;

  if p_for = 'BL' then
    if b.costing_later then
      return 'This booking is marked "Costing later". Enter the charges and clear that tick before issuing the BL.';
    end if;
    if not exists (select 1 from public.booking_charges c where c.booking_id = b.id and coalesce(c.amount, 0) > 0) then
      return 'Add at least one charge line with an amount (or mark the booking "Costing later" and finish costing before issuing the BL).';
    end if;
    v_rel := public.release_blocked_reason(b.id, null);
    if v_rel is not null then return v_rel; end if;
    v_vgm := public.booking_vgm_missing(b.id);
    if v_vgm is not null then return v_vgm; end if;
  end if;

  if p_for = 'CRO' and b.depot_id is null then
    return 'Choose the Empty Pickup Depot before issuing the CRO.';
  end if;

  if b.hazmat_status = 'Haz' then
    v_h := coalesce(b.hazmat_details, '{}'::jsonb);
    if coalesce(trim(v_h ->> 'unNo'), '') = '' or coalesce(trim(v_h ->> 'imoClass'), '') = '' then
      return 'Hazardous cargo needs the UN number and IMO class before documents are issued.';
    end if;
    if coalesce(trim(b.msds_path), '') = '' then
      return 'Hazardous cargo needs the MSDS uploaded before documents are issued.';
    end if;
  end if;
  if b.cargo_class = 'Reefer' and (b.reefer_set_temp_c is null or coalesce(trim(b.reefer_ventilation), '') = '') then
    return 'Reefer cargo needs the set temperature and ventilation before documents are issued.';
  end if;
  if b.cargo_class = 'Oversize' and (coalesce(b.oversize_length_cm, 0) <= 0 or coalesce(b.oversize_width_cm, 0) <= 0 or coalesce(b.oversize_height_cm, 0) <= 0) then
    return 'Oversize cargo needs length, width and height before documents are issued.';
  end if;
  return null;
end $function$;

-- 6. sanctions / restricted party check
create table if not exists public.restricted_lanes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  country text not null,
  note text,
  created_at timestamptz not null default now()
);
alter table public.restricted_lanes enable row level security;
drop policy if exists "staff read restricted_lanes" on public.restricted_lanes;
create policy "staff read restricted_lanes" on public.restricted_lanes for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
drop policy if exists "admin write restricted_lanes" on public.restricted_lanes;
create policy "admin write restricted_lanes" on public.restricted_lanes for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin')
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');

-- why a booking needs extra care (empty array = nothing flagged)
create or replace function public.bk_sanctions_hits(b public.bookings) returns text[]
language plpgsql stable security definer set search_path to 'public' as $$
declare r text[] := '{}'; x record;
begin
  for x in select p.display_name, p.sanctions_status from public.parties p
            where p.tenant_id = b.tenant_id and p.sanctions_status = 'Flagged'
              and (p.id::text = b.booking_party_id
                   or upper(trim(p.display_name)) in (upper(trim(coalesce(b.booking_party_name, ''))), upper(trim(coalesce(b.shipper, ''))), upper(trim(coalesce(b.consignee, ''))), upper(trim(coalesce(b.notify_party, '')))))
  loop r := array_append(r, 'party ' || x.display_name || ' is flagged'); end loop;
  for x in select l.country from public.restricted_lanes l
            where l.tenant_id = b.tenant_id
              and exists (select 1 from public.sea_ports s where s.country ilike l.country and (upper(s.code) = upper(trim(coalesce(b.pol, ''))) or upper(s.name) = upper(trim(coalesce(b.pol, ''))) or upper(s.code) = upper(trim(coalesce(b.pod, ''))) or upper(s.name) = upper(trim(coalesce(b.pod, '')))))
  loop r := array_append(r, 'the lane touches ' || x.country); end loop;
  return r;
end $$;

-- confirm needs the approval; the approval is raised once
create or replace function public.bk_sanctions_confirm() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare h text[];
begin
  if tg_op = 'UPDATE' and old.workflow_status = 'Booked' and new.workflow_status not in ('Booked', 'Hold', 'Cancelled') then
    h := public.bk_sanctions_hits(new);
    if array_length(h, 1) > 0 and not exists (select 1 from public.approvals x where x.entity_type = 'sanctions_check' and x.entity_id = new.id::text and x.status = 'Approved') then
      raise exception 'This booking cannot be confirmed yet: %. An Admin must approve the sanctions check first.', array_to_string(h, '; ') using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ab_bk_sanctions_confirm on public.bookings;
create trigger ab_bk_sanctions_confirm before update on public.bookings for each row execute function public.bk_sanctions_confirm();

create or replace function public.bk_sanctions_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare h text[];
begin
  h := public.bk_sanctions_hits(new);
  if array_length(h, 1) > 0 and not exists (select 1 from public.approvals x where x.entity_type = 'sanctions_check' and x.entity_id = new.id::text and x.status in ('Pending', 'Approved')) then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (new.tenant_id, 'sanctions_check', new.id::text, new.booking_ref, 'Sanctions check on ' || new.booking_ref || ': ' || array_to_string(h, '; '),
            coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('booking_id', new.id, 'reasons', to_jsonb(h)));
  end if;
  return null;
end $$;
drop trigger if exists zz_bk_sanctions_approval on public.bookings;
create trigger zz_bk_sanctions_approval after insert or update of booking_party_id, booking_party_name, shipper, consignee, notify_party, pol, pod on public.bookings for each row execute function public.bk_sanctions_approval();
