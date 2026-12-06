-- 0222: F5 lists and masters (brief RKS_F5_LISTS_MASTERS). NOT APPLIED: waits for Ameya's yes.
--  1. Approvals: an Admin may approve their own request (staff never); agent_charges, soa_reopen and soa_no_carry still need a second Admin.
--     The approval rules list drops Booking deletes and Quotation margins and adds Booking change, resume and reuse.
--  2. Banks master gets USD columns (bank name, account, SWIFT); the USD debit/credit note bank box shows when they are filled.
--  3. IEC and GSTIN are required for an Indian party only; a foreign party needs its country and a tax or company ID. The Admin waiver (waive_iec_gstin) is now audited.
--  4. Customer merge preview (was/now with counts) for an Admin-picked survivor and duplicates. merge_parties itself is unchanged.
--  5. Container numbers are checked with the ISO 6346 check digit on the server too.
--  6. Dated Discharge and Port in on every container tick the matching lifecycle step (Arrived at ..., Gate-in at port); Port out has no matching step.
--  Nothing in this file edits, merges or deletes a real record.

-- 1. approvals
create or replace function public.guard_approval_decision() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_self boolean;
begin
  if old.status = 'Pending' and new.status in ('Approved', 'Rejected') then
    if auth.uid() is null then return new; end if;
    if new.status = 'Rejected' and coalesce(trim(new.reject_reason), '') = '' then
      raise exception 'A rejection needs a reason.' using errcode = 'restrict_violation';
    end if;
    select name into v_me from public.profiles where id = auth.uid();
    v_self := lower(trim(coalesce(v_me, ''))) = lower(trim(old.requested_by));
    if v_self and new.status = 'Rejected' then
      new.decided_by := v_me; new.decided_at := coalesce(new.decided_at, now()); return new;
    end if;
    if not public.is_approver() then raise exception 'Only an Admin or an Approver can decide an approval.' using errcode = 'insufficient_privilege'; end if;
    if (v_self or (old.requested_by_user is not null and old.requested_by_user = auth.uid()))
       and not (public.auth_role() = 'admin' and old.entity_type not in ('agent_charges', 'soa_reopen', 'soa_no_carry')) then
      raise exception 'You cannot decide your own request.' using errcode = 'restrict_violation';
    end if;
    new.decided_by := v_me; new.decided_at := coalesce(new.decided_at, now());
  end if;
  return new;
end $$;

create or replace function public.approval_matrix() returns table (entity_type text, label text, second_admin boolean)
language sql stable security definer set search_path to 'public' as $$
  select * from (values
    ('invoice_note','Credit and debit notes',false),
    ('booking_change','Change of a key booking field',false),
    ('booking_resume','Resume a held booking',false),
    ('booking_reuse','Reuse a held booking',false),
    ('vendor_bill_variance','Vendor bills (purchase invoices)',false),
    ('invoice_release','Release before payment',false),
    ('master_change','New master record',false),
    ('portal_account','Portal logins',false),
    ('hazardous_cargo','Hazardous booking',false),
    ('booking_field_edit','Edit a locked document field (new version)',false),
    ('credit_note','Invoice change',false),
    ('mark_as_paid','Payments',false),
    ('detention_waiver_early','Early release of a detention waiver',false),
    ('agent_charges','Change to agreed charges',true),
    ('soa_reopen','Reopen a Completed SOA',true),
    ('soa_no_carry','Do not carry forward an SOA balance',true)
  ) v(entity_type, label, second_admin) where public.auth_tenant_id() is not null
$$;

-- 2. banks: USD columns
alter table public.master_banks add column if not exists usd_bank_name text, add column if not exists usd_account_no text, add column if not exists usd_swift text;

-- 3. IEC / GSTIN for Indian parties only
create or replace function public.guard_ff_new_booking() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_rks boolean; v_party public.parties%rowtype; v_over jsonb; v_indian boolean;
begin
  if auth.uid() is null then return new; end if;
  if coalesce(current_setting('app.allow_incomplete_booking', true), '') = '1' then return new; end if;
  if not (public.can_write_ff() or public.auth_role() = 'documentation') then return new; end if;
  select exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') into v_rks;
  if not v_rks then return new; end if;
  if new.parent_id is not null then return new; end if;  -- an LCL child HBL follows its parent
  if new.mode not in ('Sea FCL', 'Sea LCL', 'Air') then raise exception 'The mode must be Sea FCL, Sea LCL or Air.' using errcode = 'check_violation'; end if;
  if new.is_consol_parent and new.mode <> 'Sea LCL' then raise exception 'LCL consolidation is only for Sea LCL.' using errcode = 'check_violation'; end if;
  if new.booking_type is null then raise exception 'Choose Import or Export.' using errcode = 'check_violation'; end if;
  if not new.is_consol_parent then
    if coalesce(trim(new.commodity), '') = '' then raise exception 'Required: commodity.' using errcode = 'check_violation'; end if;
    if new.booking_party_id is null and coalesce(trim(new.customer_name), '') = '' then raise exception 'Choose the booking party.' using errcode = 'check_violation'; end if;
  end if;
  if coalesce(trim(new.origin), '') = '' or coalesce(trim(new.port_of_loading), '') = '' or coalesce(trim(new.destination), '') = '' then
    raise exception 'Port of Receipt, Port of Loading and Port of Destination are required.' using errcode = 'check_violation';
  end if;
  if new.booking_party_id is not null then
    select * into v_party from public.parties where id = new.booking_party_id;
    if found then
      if lower(coalesce(v_party.status, '')) = 'blacklisted' then
        raise exception '% is blacklisted. A blacklisted customer cannot get a new booking.', coalesce(v_party.display_name, v_party.legal_name) using errcode = 'restrict_violation';
      end if;
      -- F5 (J4): IEC and GSTIN are required for an Indian party only; a foreign party needs its country and a tax or company ID instead.
      v_indian := coalesce(trim(v_party.country), '') = '' or v_party.country ~* '^(india|in|ind|bharat)$';
      if coalesce(trim(v_party.iec_gstin_waiver), '') = '' and not exists (select 1 from public.ff_shipments o where o.booking_party_id = new.booking_party_id and o.id <> new.id and o.deleted_at is null) then
        if v_indian and (coalesce(trim(v_party.iec), '') = '' or coalesce(trim(v_party.gstin), '') = '') then
          raise exception 'IEC and GSTIN are needed before the first booking. Admin can add the customer without them, with a reason.' using errcode = 'restrict_violation';
        elsif not v_indian and (coalesce(trim(v_party.country), '') = '' or (coalesce(trim(v_party.tax_id), '') = '' and coalesce(trim(v_party.gstin), '') = '' and coalesce(trim(v_party.iec), '') = '')) then
          raise exception 'A foreign customer needs its country and its tax or company ID before the first booking. Admin can add the customer without them, with a reason.' using errcode = 'restrict_violation';
        end if;
      end if;
      v_over := public.customer_overdue(new.booking_party_id);
      if (v_over ->> 'count')::int > 0 then new.overdue_at_creation := v_over || jsonb_build_object('at', now()); end if;  -- warning only; kept on the booking and in its audit row
    end if;
  end if;
  return new;
end $$;

create or replace function public.waive_iec_gstin(p_party uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can approve a customer without IEC and GSTIN.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  update public.parties set iec_gstin_waiver = trim(p_reason) where id = p_party and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That party does not exist.' using errcode = 'no_data_found'; end if;
  perform public.audit_event('IEC_GSTIN_WAIVED', 'parties', p_party, jsonb_build_object('reason', trim(p_reason)));
end $$;

-- 4. merge preview: what would move, for the survivor and each duplicate (nothing is changed)
create or replace function public.party_merge_preview(p_keep uuid, p_drops uuid[]) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare k public.parties%rowtype; d public.parties%rowtype; v_id uuid; v_list jsonb := '[]'::jsonb; r record; v_other int; v_b int; v_i int;
begin
  if not public.is_admin() then raise exception 'Only an Admin can preview a merge.' using errcode = 'insufficient_privilege'; end if;
  select * into k from public.parties where id = p_keep and tenant_id = public.auth_tenant_id() and merged_into is null;
  if k.id is null then raise exception 'The party to keep does not exist or is already merged.' using errcode = 'no_data_found'; end if;
  foreach v_id in array p_drops loop
    select * into d from public.parties where id = v_id and tenant_id = public.auth_tenant_id() and merged_into is null;
    if d.id is null then raise exception 'A duplicate does not exist or is already merged.' using errcode = 'no_data_found'; end if;
    if v_id = p_keep then raise exception 'The party to keep cannot also be a duplicate.' using errcode = 'restrict_violation'; end if;
    select count(*) into v_b from public.ff_shipments where booking_party_id = v_id and deleted_at is null;
    select count(*) into v_i from public.invoices where party_id = v_id and deleted_at is null;
    v_other := 0;
    for r in select c.conrelid::regclass::text as tbl, a.attname::text as col from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
              where c.confrelid = 'public.parties'::regclass and c.contype = 'f' and array_length(c.conkey, 1) = 1 loop
      declare n int; begin execute format('select count(*) from %s where %I = $1', r.tbl, r.col) into n using v_id; v_other := v_other + coalesce(n, 0); end;
    end loop;
    v_list := v_list || jsonb_build_object('id', d.id, 'name', coalesce(d.display_name, d.legal_name), 'roles', to_jsonb(d.roles), 'is_test', d.is_test, 'bookings', v_b, 'invoices', v_i, 'linked_rows', v_other,
                                           'mixed_test', d.is_test is distinct from k.is_test);
  end loop;
  return jsonb_build_object('keep', jsonb_build_object('id', k.id, 'name', coalesce(k.display_name, k.legal_name), 'roles', to_jsonb(k.roles), 'is_test', k.is_test), 'drops', v_list);
end $$;
revoke all on function public.party_merge_preview(uuid, uuid[]) from public, anon;
grant execute on function public.party_merge_preview(uuid, uuid[]) to authenticated;

-- 5. ISO 6346 on the server
create or replace function public.iso6346_valid(p_no text) returns boolean language plpgsql immutable as $$
declare s text := upper(regexp_replace(coalesce(p_no, ''), '[^A-Za-z0-9]', '', 'g')); v int[] := array[10,12,13,14,15,16,17,18,19,20,21,23,24,25,26,27,28,29,30,31,32,34,35,36,37,38];
        total int := 0; i int; ch text; val int;
begin
  if s !~ '^[A-Z]{4}[0-9]{7}$' then return false; end if;
  for i in 1..10 loop
    ch := substr(s, i, 1);
    val := case when ch ~ '[A-Z]' then v[ascii(ch) - 64] else ch::int end;
    total := total + val * (2 ^ (i - 1))::int;
  end loop;
  return (total % 11) % 10 = substr(s, 11, 1)::int;
end $$;

create or replace function public.guard_container_iso() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(trim(new.container_no), '') = '' then return new; end if;
  if not public.is_rks_tenant((select tenant_id from public.ff_shipments where id = new.ff_shipment_id)) then return new; end if;
  if not public.iso6346_valid(new.container_no) then
    raise exception '% is not a valid container number (the check digit does not match).', new.container_no using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_container_iso on public.ff_containers;
create trigger aa_guard_container_iso before insert or update of container_no on public.ff_containers for each row execute function public.guard_container_iso();

-- 6. container dates -> steps (Discharge, Port in, Empty return, Delivery)
create or replace function public.tick_from_container_dates() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_pat text; v_step uuid; v_total int; v_done int; v_date date;
begin
  if new.skipped or new.done_on is null or auth.uid() is null then return new; end if;
  v_pat := case new.step_key when 'empty_return' then 'Empty return%' when 'delivery' then 'Delivered%' when 'discharge' then 'Arrived at%' when 'port_in' then 'Gate-in%' else null end;
  if v_pat is null then return new; end if;
  select count(*) into v_total from public.ff_containers where ff_shipment_id = new.ff_shipment_id;
  select count(*), max(done_on) into v_done, v_date from public.ff_container_activity_marks where ff_shipment_id = new.ff_shipment_id and step_key = new.step_key and not skipped and done_on is not null;
  if v_total = 0 or v_done < v_total then return new; end if;
  select x.id into v_step from public.ff_steps_for(new.ff_shipment_id) x where x.name ilike v_pat limit 1;
  if v_step is null then return new; end if;
  if exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = new.ff_shipment_id and t.step_id = v_step and t.unticked_at is null) then return new; end if;
  begin
    perform public.tick_ff_step(new.ff_shipment_id, v_step, v_date, 'Set from the container dates');
  exception when others then
    perform public.audit_event('CONTAINER_DATE_STEP_NOT_TICKED', 'ff_shipments', new.ff_shipment_id, jsonb_build_object('step', new.step_key, 'why', sqlerrm));
  end;
  return new;
end $$;
