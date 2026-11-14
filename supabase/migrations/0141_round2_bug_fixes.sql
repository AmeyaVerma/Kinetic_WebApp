-- Round 2, part A: fixes for the bugs TEST logged (BUGS.md).
--   BUG-006  end_employee_access only for an employee being exited, in the caller's company
--   BUG-007  merge_parties only within the caller's own company
--   BUG-008  duplicate-GSTIN check looks inside one company only
--   BUG-009  set_test_flag('party') has the company filter
--   BUG-005  a vendor line with no buy rate sends its bill to approval; the close gate counts it
--   BUG-004  accept_quotation reports a quote that cannot be accepted
--   BUG-001  Tracker last update visible to every staff role (narrow function)
--   BUG-002  Tracker view returns nothing to portal users

------------------------------------------------------------ BUG-006
create or replace function public.end_employee_access(p_email text) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid; n int := 0; v_emp public.employees%rowtype;
begin
  if not public.can_write_hr() then raise exception 'Only HR or Admin can end an employee''s access.' using errcode = 'insufficient_privilege'; end if;
  -- the person must be an employee of this company who is on notice or has exited
  select * into v_emp from public.employees e
   where e.tenant_id = public.auth_tenant_id() and lower(e.email) = lower(trim(p_email)) and e.status in ('On Notice', 'Exited') limit 1;
  if not found then
    raise exception 'That person is not an employee on notice or exited in this company, so their access cannot be ended here.' using errcode = 'restrict_violation';
  end if;
  perform set_config('app.end_access', '1', true);
  for v_uid in
    select p.id from public.profiles p
     where lower(p.email) = lower(trim(p_email)) and p.id <> auth.uid()
       and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = public.auth_tenant_id())
       -- never an Admin of any company, and never a customer or agent login
       and not exists (select 1 from public.memberships m where m.user_id = p.id and m.role = 'admin')
       and not exists (select 1 from public.portal_accounts pa where pa.user_id = p.id)
  loop
    update public.profiles set status = 'Suspended' where id = v_uid;
    delete from auth.refresh_tokens where user_id = v_uid::text;
    delete from auth.sessions where user_id = v_uid;
    n := n + 1;
  end loop;
  perform set_config('app.end_access', '', true);
  return n;
end $$;

------------------------------------------------------------ BUG-007
create or replace function public.merge_parties(p_survivor uuid, p_duplicate uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare s public.parties%rowtype; d public.parties%rowtype; nb int := 0; nf int := 0; ni int := 0; np int := 0;
begin
  if not public.is_admin() then raise exception 'Only an Admin can merge parties.' using errcode = 'insufficient_privilege'; end if;
  if p_survivor = p_duplicate then raise exception 'Choose two different parties.' using errcode = 'restrict_violation'; end if;
  select * into s from public.parties where id = p_survivor and tenant_id = public.auth_tenant_id();
  select * into d from public.parties where id = p_duplicate and tenant_id = public.auth_tenant_id();
  if s.id is null or d.id is null then raise exception 'Both parties must belong to the company you are working in.' using errcode = 'no_data_found'; end if;
  if d.merged_into is not null or s.merged_into is not null then raise exception 'A merged party cannot be merged again.' using errcode = 'restrict_violation'; end if;

  update public.bookings set booking_party_id = p_survivor::text, booking_party_name = coalesce(s.display_name, s.legal_name)
   where booking_party_id = p_duplicate::text and tenant_id = s.tenant_id;
  get diagnostics nb = row_count;
  update public.ff_shipments set booking_party_id = p_survivor where booking_party_id = p_duplicate and tenant_id = s.tenant_id;
  update public.ff_shipments set shipper_party_id = p_survivor where shipper_party_id = p_duplicate and tenant_id = s.tenant_id;
  update public.ff_shipments set consignee_party_id = p_survivor where consignee_party_id = p_duplicate and tenant_id = s.tenant_id;
  update public.ff_shipments set notify_party_id = p_survivor where notify_party_id = p_duplicate and tenant_id = s.tenant_id;
  get diagnostics nf = row_count;
  perform set_config('app.invoice_change_apply', '1', true);
  update public.invoices set party_id = p_survivor where party_id = p_duplicate and tenant_id = s.tenant_id;
  get diagnostics ni = row_count;
  perform set_config('app.invoice_change_apply', '', true);
  update public.portal_accounts set party_id = p_survivor where party_id = p_duplicate and tenant_id = s.tenant_id;
  get diagnostics np = row_count;
  update public.booking_requests set party_id = p_survivor where party_id = p_duplicate and tenant_id = s.tenant_id;
  update public.party_branches set party_id = p_survivor where party_id = p_duplicate and tenant_id = s.tenant_id;
  update public.party_authorized_persons set party_id = p_survivor where party_id = p_duplicate and tenant_id = s.tenant_id;
  update public.party_documents set party_id = p_survivor where party_id = p_duplicate and tenant_id = s.tenant_id;

  update public.parties set aliases = (select array(select distinct x from unnest(aliases || array[d.code, d.legal_name, d.display_name] || d.aliases) x where x is not null and x <> '')) where id = p_survivor;
  update public.parties set merged_into = p_survivor, gstin = null where id = p_duplicate;
  return jsonb_build_object('bookings', nb, 'shipments', nf, 'invoices', ni, 'portal_accounts', np);
end $$;

------------------------------------------------------------ BUG-008
create or replace function public.guard_party_duplicate() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_other text;
begin
  if coalesce(trim(new.gstin), '') = '' then return new; end if;
  if tg_op = 'UPDATE' and new.gstin is not distinct from old.gstin then return new; end if;
  select p.display_name into v_other from public.parties p
   where upper(trim(p.gstin)) = upper(trim(new.gstin)) and p.id <> new.id and p.merged_into is null
     and p.tenant_id = new.tenant_id limit 1;
  if v_other is not null then
    raise exception 'A party with GSTIN % already exists: %. Open that one, or merge the two.', upper(trim(new.gstin)), v_other using errcode = 'unique_violation';
  end if;
  return new;
end $$;

------------------------------------------------------------ BUG-009
create or replace function public.set_test_flag(p_kind text, p_id uuid, p_value boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can change this.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.invoice_change_apply', '1', true);
  if p_kind = 'booking' then update public.bookings set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  elsif p_kind = 'shipment' then update public.ff_shipments set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  elsif p_kind = 'invoice record' then update public.invoices set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  elsif p_kind = 'party' then update public.parties set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  elsif p_kind = 'agent' then update public.agents set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  elsif p_kind = 'portal login' then update public.portal_accounts set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  else raise exception 'Unknown kind.' using errcode = 'restrict_violation';
  end if;
  perform set_config('app.invoice_change_apply', '', true);
end $$;

-- list_test_data listed parties of every company: keep to this one.
create or replace function public.list_test_data()
returns table (kind text, id uuid, label text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then return; end if;
  return query
    select 'booking'::text, b.id, b.booking_ref from public.bookings b where b.is_test and b.tenant_id = public.auth_tenant_id()
    union all select 'shipment', f.id, f.ref from public.ff_shipments f where f.is_test and f.tenant_id = public.auth_tenant_id()
    union all select 'invoice record', i.id, i.invoice_no from public.invoices i where i.is_test and i.tenant_id = public.auth_tenant_id()
    union all select 'party', p.id, coalesce(p.display_name, p.legal_name) from public.parties p where p.is_test and p.tenant_id = public.auth_tenant_id()
    union all select 'agent', a.id, a.name from public.agents a where a.is_test and a.tenant_id = public.auth_tenant_id()
    union all select 'portal login', pa.id, pa.user_id::text from public.portal_accounts pa where pa.is_test and pa.tenant_id = public.auth_tenant_id()
    order by 1, 3;
end $$;

------------------------------------------------------------ BUG-005
create or replace function public.enter_vendor_bill(p_line uuid, p_bill_no text, p_bill_date date, p_amount numeric, p_currency text default 'INR', p_fx numeric default 1)
returns uuid language plpgsql security definer set search_path to 'public' as $fn$
declare l public.ff_vendor_lines%rowtype; v_inr numeric; v_var numeric; v_id uuid; v_me text; v_aid uuid; v_status text; v_why text;
begin
  if not public.can_enter_vendor_bills() then raise exception 'Only Operations, Finance or Admin can enter a vendor bill.' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.ff_vendor_lines where id = p_line and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That vendor line does not exist.' using errcode = 'no_data_found'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter the bill amount.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.vendor_bills where vendor_line_id = p_line and status in ('Entered','Matched','Variance','Paid')) then
    raise exception 'This vendor line already has a bill. Reject or correct it first.' using errcode = 'restrict_violation';
  end if;
  v_inr := round(p_amount * coalesce(p_fx, 1), 2);
  v_var := case when coalesce(l.buy_amount, 0) > 0 then round((v_inr - l.buy_amount) / l.buy_amount * 100, 2) else null end;
  -- no buy rate to check it against, or more than 10% off it: a person decides
  v_status := case when v_var is null or abs(v_var) > 10 then 'Variance' else 'Matched' end;
  v_why := case when v_var is null then 'has no buy rate to check against' else 'differs from the buy rate by ' || v_var || '%' end;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.vendor_bills (tenant_id, ff_shipment_id, vendor_line_id, vendor_name, bill_no, bill_date, amount, currency, fx_rate, amount_inr, variance_pct, status, created_by)
  values (l.tenant_id, l.ff_shipment_id, l.id, l.vendor_name, trim(p_bill_no), coalesce(p_bill_date, current_date), p_amount, p_currency, coalesce(p_fx, 1), v_inr, v_var, v_status, coalesce(v_me, 'Staff'))
  returning id into v_id;

  if v_status = 'Matched' then
    update public.ff_vendor_lines set billed_amount = v_inr, variance_flag = false where id = l.id;
  else
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (l.tenant_id, 'vendor_bill_variance', v_id::text, trim(p_bill_no),
            'Vendor bill ' || trim(p_bill_no) || ' ' || v_why, coalesce(v_me, 'Staff'), 'Pending',
            jsonb_build_object('vendorBillId', v_id, 'buy', l.buy_amount, 'billed', v_inr, 'variancePct', v_var))
    returning id into v_aid;
    update public.vendor_bills set approval_id = v_aid where id = v_id;
  end if;
  return v_id;
end $fn$;

create or replace function public.guard_ff_financial_close() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare n int;
begin
  if new.stage in ('Financial Close', 'Closed') and old.stage is distinct from new.stage and old.stage is distinct from 'Closed' then
    -- a line counts if it has a buy rate OR any bill, and it is unmatched until a bill has been matched
    select count(*) into n from public.ff_vendor_lines l
     where l.ff_shipment_id = new.id and l.billed_amount is null
       and (coalesce(l.buy_amount, 0) > 0 or exists (select 1 from public.vendor_bills b where b.vendor_line_id = l.id and b.status <> 'Rejected'));
    if n > 0 then
      raise exception '% vendor line(s) have no matched bill. Enter and match every vendor bill before financial close.', n using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end $fn$;

------------------------------------------------------------ BUG-004
create or replace function public.accept_quotation(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare n int;
begin
  if not public.can_write_ff() then raise exception 'You cannot do this.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.quotation_apply', '1', true);
  update public.quotations set status = 'Accepted'
   where id = p_id and tenant_id = public.auth_tenant_id() and status = 'Sent' and valid_until >= current_date;
  get diagnostics n = row_count;
  perform set_config('app.quotation_apply', '', true);
  if n = 0 then raise exception 'Only a sent quotation that is still valid can be accepted.' using errcode = 'restrict_violation'; end if;
end $fn$;

------------------------------------------------------ BUG-001 and BUG-002
-- Time and name of the latest change to one record, for any staff role, without opening audit_log.
create or replace function public.last_update_of(p_record uuid)
returns table (changed_at timestamptz, actor_name text)
language sql stable security definer set search_path to 'public' as $$
  select a.changed_at, p.name
    from public.audit_log a left join public.profiles p on p.id = a.actor_id
   where public.is_staff() and a.record_id = p_record and a.tenant_id = public.auth_tenant_id()
   order by a.changed_at desc limit 1
$$;
revoke all on function public.last_update_of(uuid) from public, anon;
grant execute on function public.last_update_of(uuid) to authenticated;

create or replace view public.tracker_view with (security_invoker = true) as
select
  b.tenant_id, 'booking'::text as kind, b.id, b.booking_ref as ref, b.booking_party_name as customer,
  b.direction as mode_or_direction, b.pol, b.pod,
  nullif(concat_ws(' ', b.vessel_name, b.voyage_no), '') as carrier,
  nullif(array_to_string(b.container_nos, ', '), '') as cargo_ref,
  b.etd, b.eta,
  public.booking_stage(b.id, b.direction, b.cancelled, b.voided) as stage,
  public.booking_next_action(b.id, b.direction, b.cancelled, b.voided) as next_action,
  la.changed_at as last_update_at, la.actor_name as last_update_by,
  coalesce(b.cancelled, false) as cancelled, coalesce(b.voided, false) as voided,
  (not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and exists (
     select 1 from unnest(array[b.planned_si_cutoff, b.planned_vgm_cutoff, b.planned_cy_cutoff]) c
      where c is not null and c between now() and now() + interval '3 days')) as flag_cutoff,
  (b.direction = 'Import' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
     and b.free_days_dest is not null
     and (coalesce(b.arrival_date, b.eta::date) + b.free_days_dest) between current_date and current_date + 3) as flag_free_days,
  false as flag_credit_hold,
  lower(concat_ws(' ', b.booking_ref, b.booking_party_name, b.pol, b.pod, b.vessel_name, b.voyage_no, b.hbl_no, b.mbl_no,
        array_to_string(b.container_nos, ' '),
        (select string_agg(x.bl_number || ' ' || coalesce(x.mbl_number, ''), ' ') from public.bls x where x.booking_id = b.id))) as search_text,
  b.created_at,
  b.is_test
from public.bookings b
left join lateral public.last_update_of(b.id) la on true
where public.is_staff()
union all
select
  f.tenant_id, 'ff'::text, f.id, f.ref, f.customer_name, f.mode, f.origin, f.destination,
  nullif(coalesce(f.carrier_name, concat_ws(' ', f.airline, f.flight_no)), ''),
  nullif(coalesce(f.awb_no, f.lr_number, f.number_of_containers), ''),
  f.etd, f.eta,
  case when f.workflow_status = 'Cancelled' then 'Cancelled' else f.stage end,
  case when f.workflow_status = 'Cancelled' or f.stage = 'Closed' then null else
    (select s.name from (values (1,'Booking'),(2,'Carrier & Pickup'),(3,'Documentation'),(4,'Export & Transit'),(5,'Arrival & Delivery'),(6,'Financial Close'),(7,'Closed')) s(ord, name)
      where s.ord = (select s2.ord + 1 from (values (1,'Booking'),(2,'Carrier & Pickup'),(3,'Documentation'),(4,'Export & Transit'),(5,'Arrival & Delivery'),(6,'Financial Close'),(7,'Closed')) s2(ord, name) where s2.name = f.stage)) end,
  la.changed_at, la.actor_name,
  coalesce(f.workflow_status = 'Cancelled', false), false, false, false, coalesce(f.credit_hold, false),
  lower(concat_ws(' ', f.ref, f.customer_name, f.origin, f.destination, f.carrier_name, f.mbl_no, f.awb_no, f.lr_number, f.vessel_name, f.voyage_no)),
  f.created_at,
  f.is_test
from public.ff_shipments f
left join lateral public.last_update_of(f.id) la on true
where public.is_staff();
grant select on public.tracker_view to authenticated;
