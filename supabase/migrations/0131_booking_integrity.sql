-- Phase 2: booking integrity, enforced in the database as well as the screens.
--   REQ-065  costing: a booking needs a priced charge line, or "Costing later";
--            Costing later blocks BL issue
--   REQ-068  a CRO cannot be issued without the Empty Pickup Depot
--   REQ-067  a container added to a booking must be in the fleet, available, and
--            not on another active booking
--   REQ-032  container number format and ISO 6346 check digit, in SQL
--   REQ-073  cargo class (Haz / Reefer / Oversize) details required before a
--            BL or CRO is issued
--   REQ-058  ETD before ETA; GSTIN format on parties and agents
--   REQ-144  a payment must equal the invoice total
--
-- Rules that look at a number only look at numbers that are NEW in the row, so
-- bookings that already exist with older data are never made unsaveable.

------------------------------------------------------------------ columns
alter table public.bookings add column if not exists costing_later boolean not null default false;
alter table public.bookings add column if not exists cargo_class text not null default 'General';
alter table public.bookings drop constraint if exists bookings_cargo_class_check;
alter table public.bookings add constraint bookings_cargo_class_check check (cargo_class in ('General','Reefer','Oversize'));
alter table public.bookings add column if not exists reefer_set_temp_c numeric;
alter table public.bookings add column if not exists reefer_ventilation text;
alter table public.bookings add column if not exists oversize_length_cm numeric;
alter table public.bookings add column if not exists oversize_width_cm numeric;
alter table public.bookings add column if not exists oversize_height_cm numeric;
alter table public.bookings add column if not exists over_height boolean not null default false;
alter table public.bookings add column if not exists over_width boolean not null default false;

------------------------------------------------------------ ISO 6346 check
create or replace function public.iso6346_problem(p_no text) returns text
language plpgsql immutable set search_path to 'public' as $$
declare
  n text := upper(regexp_replace(coalesce(p_no, ''), '[\s-]', '', 'g'));
  v_sum bigint := 0; v_val int; v_val_letter int := 10; i int; ch text; letters text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  v_check int;
begin
  if n = '' then return null; end if;
  if n !~ '^[A-Z]{4}[0-9]{7}$' then
    return 'A container number is four letters then seven digits, for example CSQU3054383.';
  end if;
  for i in 1..10 loop
    ch := substr(n, i, 1);
    if i <= 4 then
      -- letter values skip multiples of 11: A=10, B=12, ... K=21, L=23
      v_val_letter := 10;
      for v_val in 1..position(ch in letters) loop
        if v_val > 1 then v_val_letter := v_val_letter + 1; end if;
        if v_val_letter % 11 = 0 then v_val_letter := v_val_letter + 1; end if;
      end loop;
      v_sum := v_sum + v_val_letter * (2 ^ (i - 1))::bigint;
    else
      v_sum := v_sum + ch::int * (2 ^ (i - 1))::bigint;
    end if;
  end loop;
  v_check := (v_sum % 11) % 10;
  if v_check <> substr(n, 11, 1)::int then
    return 'The check digit does not match (it should be ' || v_check || '). This number may be mistyped.';
  end if;
  return null;
end $$;

-- New container numbers on a booking: valid, in the fleet, available, free.
create or replace function public.guard_booking_container_numbers() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  v_new text[]; v_old text[]; n text; v_problem text; v_status text; v_other text;
begin
  v_new := public.numbers_in_details(new.container_details);
  v_old := case when tg_op = 'UPDATE' then public.numbers_in_details(old.container_details) else '{}'::text[] end;
  foreach n in array v_new loop
    continue when n = any (v_old);
    v_problem := public.iso6346_problem(n);
    if v_problem is not null then
      raise exception 'Container % : %', n, v_problem using errcode = 'check_violation';
    end if;
    select c.status into v_status from public.containers c where c.tenant_id = new.tenant_id and upper(c.container_no) = n limit 1;
    if not found then
      raise exception 'Container % is not in the fleet. Add it to the fleet first.', n using errcode = 'check_violation';
    end if;
    if upper(coalesce(v_status, '')) not in ('AVAILABLE', 'GATE IN EMPTY') then
      raise exception 'Container % is not available (status: %).', n, coalesce(v_status, 'unknown') using errcode = 'check_violation';
    end if;
    select b.booking_ref into v_other from public.bookings b
     where b.tenant_id = new.tenant_id and b.id <> new.id
       and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
       and n = any (public.numbers_in_details(b.container_details))
     limit 1;
    if v_other is not null then
      raise exception 'Container % is already on booking %.', n, v_other using errcode = 'check_violation';
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists zz_guard_booking_container_numbers on public.bookings;
create trigger zz_guard_booking_container_numbers
before insert or update of container_details, container_nos on public.bookings
for each row execute function public.guard_booking_container_numbers();

------------------------------------------------- dates, GSTIN, lane (soft)
create or replace function public.guard_booking_dates() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if new.etd is not null and new.eta is not null and new.eta < new.etd
     and (tg_op = 'INSERT' or new.eta is distinct from old.eta or new.etd is distinct from old.etd) then
    raise exception 'ETA cannot be before ETD.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists guard_booking_dates on public.bookings;
create trigger guard_booking_dates before insert or update of etd, eta on public.bookings
for each row execute function public.guard_booking_dates();

create or replace function public.gstin_problem(p_gstin text, p_pan text default null) returns text
language plpgsql immutable set search_path to 'public' as $$
declare g text := upper(trim(coalesce(p_gstin, '')));
begin
  if g = '' then return null; end if;
  if g !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    return 'GSTIN must be 15 characters: 2-digit state code, the 10-character PAN, then 3 more (for example 27AABCK1234F1Z5).';
  end if;
  if substr(g, 1, 2)::int not between 1 and 38 and substr(g, 1, 2)::int not in (97, 99) then
    return 'The first two digits of the GSTIN are not a valid state code.';
  end if;
  if coalesce(trim(p_pan), '') <> '' and substr(g, 3, 10) <> upper(trim(p_pan)) then
    return 'The PAN inside the GSTIN does not match the PAN on this record.';
  end if;
  return null;
end $$;

create or replace function public.guard_gstin() returns trigger
language plpgsql set search_path to 'public' as $$
declare v text;
begin
  if tg_op = 'UPDATE' and new.gstin is not distinct from old.gstin and new.pan is not distinct from old.pan then
    return new;
  end if;
  v := public.gstin_problem(new.gstin, new.pan);
  if v is not null then raise exception '%', v using errcode = 'check_violation'; end if;
  return new;
end $$;
drop trigger if exists guard_gstin on public.parties;
create trigger guard_gstin before insert or update of gstin, pan on public.parties for each row execute function public.guard_gstin();

------------------------------------------------ cargo, costing, CRO, BL gates
-- One place that says what is missing before a booking's documents may be issued.
create or replace function public.booking_issue_problem(p_booking uuid, p_for text) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; v_h jsonb;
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
  end if;

  if p_for = 'CRO' and b.depot_id is null then
    return 'Choose the Empty Pickup Depot before issuing the CRO.';
  end if;

  if b.hazmat_status = 'Haz' then
    v_h := coalesce(b.hazmat_details, '{}'::jsonb);
    if coalesce(trim(v_h ->> 'unNo'), '') = '' or coalesce(trim(v_h ->> 'imoClass'), '') = '' then
      return 'Hazardous cargo needs the UN number and IMO class before documents are issued.';
    end if;
  end if;
  if b.cargo_class = 'Reefer' and (b.reefer_set_temp_c is null or coalesce(trim(b.reefer_ventilation), '') = '') then
    return 'Reefer cargo needs the set temperature and ventilation before documents are issued.';
  end if;
  if b.cargo_class = 'Oversize' and (coalesce(b.oversize_length_cm, 0) <= 0 or coalesce(b.oversize_width_cm, 0) <= 0 or coalesce(b.oversize_height_cm, 0) <= 0) then
    return 'Oversize cargo needs length, width and height before documents are issued.';
  end if;
  return null;
end $$;
revoke all on function public.booking_issue_problem(uuid, text) from public, anon;
grant execute on function public.booking_issue_problem(uuid, text) to authenticated;

create or replace function public.guard_bl_issue_gates() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if new.status = 'Issued' and (tg_op = 'INSERT' or old.status is distinct from 'Issued') then
    v := public.booking_issue_problem(new.booking_id, 'BL');
    if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_bl_issue_gates on public.bls;
create trigger guard_bl_issue_gates before insert or update of status on public.bls
for each row execute function public.guard_bl_issue_gates();

create or replace function public.guard_cro_issue_gates() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if new.status = 'Issued' and (tg_op = 'INSERT' or old.status is distinct from 'Issued') then
    v := public.booking_issue_problem(new.booking_id, 'CRO');
    if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_cro_issue_gates on public.cro_documents;
create trigger guard_cro_issue_gates before insert or update of status on public.cro_documents
for each row execute function public.guard_cro_issue_gates();

------------------------------------------------------ full-amount payment
create or replace function public.request_mark_paid(p_invoice uuid, p_method text, p_amount numeric, p_reference text, p_paid_on date, p_proof_path text default null)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_inv public.invoices%rowtype; v_me text;
begin
  if not public.is_staff_writer() then raise exception 'Only staff can record a payment.' using errcode = 'insufficient_privilege'; end if;
  if p_method not in ('Kinetic bank', 'Payment gateway', 'Other bank') then
    raise exception 'Choose how it was paid: Kinetic bank, Payment gateway or Other bank.' using errcode = 'restrict_violation';
  end if;
  if coalesce(trim(p_reference), '') = '' then
    raise exception 'A payment reference (UTR or receipt number) is required.' using errcode = 'restrict_violation';
  end if;
  select * into v_inv from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if v_inv.paid_at is not null then raise exception 'That invoice is already marked paid.' using errcode = 'restrict_violation'; end if;
  if p_amount is null or round(p_amount, 2) <> round(coalesce(v_inv.total_inr, 0), 2) then
    raise exception 'Payment must be the full invoice amount (%). Partial payments are not accepted.', coalesce(v_inv.total_inr, 0) using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from public.approvals where entity_type = 'mark_as_paid' and entity_id = p_invoice::text and status = 'Pending') then
    raise exception 'A payment for this invoice is already waiting for approval.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (public.auth_tenant_id(), 'mark_as_paid', p_invoice::text, v_inv.booking_id, v_inv.invoice_no,
          'Mark ' || v_inv.invoice_no || ' as paid (' || p_method || ', ref ' || p_reference || ')',
          coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('method', p_method, 'amount', p_amount, 'reference', p_reference, 'paidOn', p_paid_on, 'proofPath', p_proof_path));
end $function$;
