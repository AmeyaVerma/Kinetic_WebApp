-- 0262: K14 "Soon" items (Kinetic NVOCC and fleet). NOT APPLIED: waits for Ameya's own yes.
-- Applied (when approved) through execute_sql as one begin; ... commit; transaction, because apply_migration crashes the connector.
--  1. Out-of-gauge: special equipment text on the booking; an Oversize booking raises an Admin approval ('oog_cargo', once) and documents cannot be issued until it is Approved.
--  2. Advance filing (US / EU / Canada ...): af_required + country + reference + date on the booking; a BL cannot be issued while it is required and the reference or date is blank.
--  3. Space and allocation: line_space = containers committed with a shipping line, per service and week (read by staff, written by Ops and Admin).
--  4. Fleet register: manufacture year, last cargo, plate number, inspection due, on-hire / off-hire dates, per-diem (leased boxes) on containers.
-- Only the bookings table (Kinetic NVOCC), containers (Kinetic fleet), new tables, approvals' type list and booking_issue_problem change. RKS tables are not touched.

alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array['bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request','booking_field_edit','ff_field_edit','party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real','hs_code_addition','document_request','amendment_request','master_change','mark_as_paid','document_fee_change','quotation_margin','vendor_bill_variance','discount','invoice_release','identity_change','hazardous_cargo','booking_delete','booking_resume','booking_reuse','agent_charges','soa_reopen','soa_no_carry','invoice_note','detention_waiver_early','do_release','booking_change','master_addition','invoice_identity','booking_close','booking_reopen','sanctions_check','oog_cargo']));

alter table public.bookings add column if not exists oog_equipment text;
alter table public.bookings add column if not exists af_required boolean not null default false;
alter table public.bookings add column if not exists af_country text;
alter table public.bookings add column if not exists af_ref text;
alter table public.bookings add column if not exists af_date date;

alter table public.containers add column if not exists manufacture_year integer;
alter table public.containers add column if not exists last_cargo text;
alter table public.containers add column if not exists plate_no text;
alter table public.containers add column if not exists inspection_due date;
alter table public.containers add column if not exists on_hire_date date;
alter table public.containers add column if not exists off_hire_date date;
alter table public.containers add column if not exists per_diem numeric;
alter table public.containers add column if not exists per_diem_currency text;

create table if not exists public.line_space (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id(),
  shipping_line text not null,
  service text not null default '',
  week_start date not null,
  committed integer not null check (committed >= 0),
  note text,
  created_at timestamptz not null default now(),
  unique (tenant_id, shipping_line, service, week_start)
);
alter table public.line_space enable row level security;
drop policy if exists "staff read line_space" on public.line_space;
create policy "staff read line_space" on public.line_space for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
drop policy if exists "ops write line_space" on public.line_space;
create policy "ops write line_space" on public.line_space for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'ops'))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'ops'));

-- the Oversize approval, raised once
create or replace function public.bk_oog_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.cargo_class = 'Oversize' and not exists (select 1 from public.approvals x where x.entity_type = 'oog_cargo' and x.entity_id = new.id::text and x.status in ('Pending', 'Approved')) then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (new.tenant_id, 'oog_cargo', new.id::text, new.booking_ref,
            'Out-of-gauge cargo on ' || new.booking_ref || ': ' || coalesce(new.oversize_length_cm::text, '?') || ' x ' || coalesce(new.oversize_width_cm::text, '?') || ' x ' || coalesce(new.oversize_height_cm::text, '?') || ' cm' || coalesce(', ' || nullif(trim(new.oog_equipment), ''), ''),
            coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('booking_id', new.id));
  end if;
  return null;
end $$;
drop trigger if exists zz_bk_oog_approval on public.bookings;
create trigger zz_bk_oog_approval after insert or update of cargo_class on public.bookings for each row execute function public.bk_oog_approval();

-- booking_issue_problem: as in 0260, plus the Oversize approval and the advance filing rule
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
    if b.af_required and (coalesce(trim(b.af_ref), '') = '' or b.af_date is null) then
      return 'Advance filing is required for ' || coalesce(nullif(trim(b.af_country), ''), 'this lane') || '. Enter the filing reference and date before issuing the BL.';
    end if;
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
  if b.cargo_class = 'Oversize' then
    if coalesce(b.oversize_length_cm, 0) <= 0 or coalesce(b.oversize_width_cm, 0) <= 0 or coalesce(b.oversize_height_cm, 0) <= 0 then
      return 'Oversize cargo needs length, width and height before documents are issued.';
    end if;
    if not exists (select 1 from public.approvals x where x.entity_type = 'oog_cargo' and x.entity_id = b.id::text and x.status = 'Approved') then
      return 'Out-of-gauge cargo needs an Admin approval before documents are issued (it waits on the Approvals page).';
    end if;
  end if;
  return null;
end $function$;
