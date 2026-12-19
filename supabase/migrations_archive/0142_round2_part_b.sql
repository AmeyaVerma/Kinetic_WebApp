-- Round 2, part B (database side).
--   REQ-053  the requester is told, through the outbox, when an approval is decided
--   REQ-101  master-change approval also covers branches, contacts and documents
--   REQ-149  sales owner on bookings and shipments; vendor-bill-pending flag on the Tracker
--   REQ-050  invoice records in a foreign currency carry the rate used and their INR value
--   REQ-160  MNR alert acknowledgements
--   REQ-164  alerts: vendor bills waiting for a decision, CSC expiry and lease end
--   REQ-037  storage buckets refuse files over 10 MB and types other than PDF, JPG, PNG, XLSX
--   REQ-073  MSDS on a Haz booking, required before documents are issued

------------------------------------------------------------ REQ-053
create or replace function public.notify_approval_decision() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid;
begin
  if old.status = 'Pending' and new.status in ('Approved', 'Rejected') then
    select p.id into v_uid from public.profiles p
     where p.name = new.requested_by
       and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = new.tenant_id)
     limit 1;
    if v_uid is not null then
      perform public.enqueue_notification(new.tenant_id, 'approval.' || lower(new.status), v_uid,
        'Your request was ' || lower(new.status),
        coalesce(new.summary, 'Your request') || ' was ' || lower(new.status)
          || coalesce(' by ' || new.decided_by, '')
          || case when new.status = 'Rejected' and coalesce(new.reject_reason, '') <> '' then '. Reason: ' || new.reject_reason else '.' end,
        'approval', new.id::text);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists approvals_notify_decision on public.approvals;
create trigger approvals_notify_decision after update of status on public.approvals
for each row execute function public.notify_approval_decision();
revoke all on function public.notify_approval_decision() from public, anon, authenticated;

------------------------------------------------------------ REQ-101
-- Child tables have no tenant_id of their own: the company is the one the person works in.
create or replace function public.route_master_change() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_me text; v_label text;
begin
  if current_setting('app.master_change_apply', true) = '1' or auth.uid() is null or public.is_admin() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_label := coalesce(v_row ->> 'name', v_row ->> 'legal_name', v_row ->> 'label', v_row ->> 'doc_type', v_row ->> 'code', v_row ->> 'id');
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (coalesce((v_row ->> 'tenant_id')::uuid, public.auth_tenant_id()), 'master_change', coalesce(v_row ->> 'id', ''), v_label,
          initcap(lower(tg_op)) || ' ' || replace(tg_table_name, '_', ' ') || ': ' || coalesce(v_label, ''),
          coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('table', tg_table_name, 'op', tg_op, 'old', v_old, 'new', v_new));
  if tg_op = 'UPDATE' then return old; end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['cfs_branches','cfs_contacts','cfs_documents','empty_depot_branches','empty_depot_contacts','empty_depot_documents',
                           'surveyor_branches','surveyor_contacts','surveyor_documents'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists aa_route_master_change on public.%I', t);
      execute format('create trigger aa_route_master_change before insert or update or delete on public.%I for each row execute function public.route_master_change()', t);
    end if;
  end loop;
end $$;

create or replace function public.apply_master_change(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  a public.approvals%rowtype; v_me text; v_tbl text; v_op text; v_new jsonb; v_cols text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'master_change';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then
    raise exception 'That request does not exist.' using errcode = 'no_data_found';
  end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = a.tenant_id and m.is_approver)) then
    raise exception 'Only an Admin or an Approver can approve this.' using errcode = 'insufficient_privilege';
  end if;
  if lower(coalesce(v_me, '')) = lower(a.requested_by) then
    raise exception 'You raised this request; somebody else has to approve it.' using errcode = 'restrict_violation';
  end if;
  v_tbl := a.payload ->> 'table'; v_op := a.payload ->> 'op'; v_new := a.payload -> 'new';
  if v_tbl not in ('empty_depots','cfs','surveyors','chas','vendors',
                   'cfs_branches','cfs_contacts','cfs_documents','empty_depot_branches','empty_depot_contacts','empty_depot_documents',
                   'surveyor_branches','surveyor_contacts','surveyor_documents') then
    raise exception 'Unknown record type.' using errcode = 'restrict_violation';
  end if;
  perform set_config('app.master_change_apply', '1', true);
  if v_op = 'INSERT' then
    execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)', v_tbl, v_tbl) using v_new;
  elsif v_op = 'UPDATE' then
    select string_agg(format('%I = r.%I', column_name, column_name), ', ') into v_cols
      from information_schema.columns
     where table_schema = 'public' and table_name = v_tbl and column_name not in ('id', 'tenant_id', 'created_at');
    execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) r where t.id = ($2)::uuid', v_tbl, v_cols, v_tbl) using v_new, a.entity_id;
  elsif v_op = 'DELETE' then
    execute format('delete from public.%I where id = ($1)::uuid', v_tbl) using a.entity_id;
  end if;
  perform set_config('app.master_change_apply', '', true);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $$;

------------------------------------------------------------ REQ-149
alter table public.bookings     add column if not exists sales_owner_id uuid;
alter table public.ff_shipments add column if not exists sales_owner_id uuid;

-- The people a company can name as sales owner: its members with the Sales role.
create or replace function public.sales_owners() returns table (id uuid, name text)
language sql stable security definer set search_path to 'public' as $$
  select p.id, coalesce(p.name, p.email) from public.memberships m join public.profiles p on p.id = m.user_id
   where m.tenant_id = public.auth_tenant_id() and m.role = 'sales' and p.status = 'Active' and public.is_staff()
   order by 2
$$;
revoke all on function public.sales_owners() from public, anon;
grant execute on function public.sales_owners() to authenticated;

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
  b.is_test,
  b.sales_owner_id,
  (select p.name from public.profiles p where p.id = b.sales_owner_id) as sales_owner_name,
  false as flag_vendor_bill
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
  f.is_test,
  f.sales_owner_id,
  (select p.name from public.profiles p where p.id = f.sales_owner_id),
  exists (select 1 from public.vendor_bills vb where vb.ff_shipment_id = f.id and vb.status = 'Variance')
from public.ff_shipments f
left join lateral public.last_update_of(f.id) la on true
where public.is_staff();
grant select on public.tracker_view to authenticated;

------------------------------------------------------------ REQ-050
alter table public.invoices add column if not exists fx_rate_used numeric;

-- A foreign-currency invoice record takes the latest rate on or before today: its INR value is
-- amount x rate and the rate is kept on the record. With no rate entered it stays as before (0 INR).
create or replace function public.apply_invoice_fx() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_rate numeric;
begin
  if new.currency is not null and new.currency <> 'INR' and coalesce(new.total_inr, 0) = 0 and new.fx_rate_used is null then
    select r.rate_inr into v_rate from public.fx_rates r
     where r.tenant_id = new.tenant_id and r.currency = new.currency and r.rate_date <= coalesce(new.invoice_date, current_date)
     order by r.rate_date desc limit 1;
    if v_rate is not null then
      new.fx_rate_used := v_rate;
      new.total_inr := round(coalesce(new.subtotal, 0) * v_rate, 2);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists apply_invoice_fx on public.invoices;
create trigger apply_invoice_fx before insert on public.invoices for each row execute function public.apply_invoice_fx();
revoke all on function public.apply_invoice_fx() from public, anon, authenticated;

------------------------------------------------------------ REQ-160 / 164
create table if not exists public.mnr_alert_acks (
  tenant_id    uuid not null default public.auth_tenant_id(),
  container_no text not null,
  alert_type   text not null,
  acked_by     text,
  acked_at     timestamptz not null default now(),
  primary key (tenant_id, container_no, alert_type)
);
alter table public.mnr_alert_acks enable row level security;
drop policy if exists "read alert acks" on public.mnr_alert_acks;
create policy "read alert acks" on public.mnr_alert_acks for select to authenticated using (tenant_id = public.auth_tenant_id() and public.can_read_mnr());
drop policy if exists "write alert acks" on public.mnr_alert_acks;
create policy "write alert acks" on public.mnr_alert_acks for all to authenticated
  using (tenant_id = public.auth_tenant_id() and public.can_write_mnr()) with check (tenant_id = public.auth_tenant_id() and public.can_write_mnr());

alter table public.containers add column if not exists csc_expiry date;
alter table public.containers add column if not exists lease_end date;

create or replace function public.enqueue_ops_alerts() returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare r record; v_user uuid; n int := 0;
begin
  for r in select a.id, a.tenant_id, a.summary, a.requested_by from public.approvals a
            where a.status = 'Pending' and a.requested_at < now() - interval '3 days'
              and not exists (select 1 from public.alert_log l where l.kind = 'approval_overdue' and l.key = a.id::text) loop
    insert into public.alert_log (kind, key) values ('approval_overdue', r.id::text) on conflict do nothing;
    if found then
      perform public.notify_decision_makers(r.tenant_id, 'alert.approval_overdue', 'Approval waiting over 3 days',
        r.summary || ' (requested by ' || r.requested_by || ') has been waiting more than 3 days.', 'approval', r.id::text);
      n := n + 1;
    end if;
  end loop;

  for r in select f.id, f.tenant_id, f.ref from public.ff_shipments f
            where coalesce(f.credit_hold, false) and coalesce(f.workflow_status, '') <> 'Cancelled'
              and not exists (select 1 from public.alert_log l where l.kind = 'credit_hold' and l.key = f.id::text) loop
    insert into public.alert_log (kind, key) values ('credit_hold', r.id::text) on conflict do nothing;
    if found then
      perform public.notify_decision_makers(r.tenant_id, 'alert.credit_hold', 'Shipment on credit hold',
        'Shipment ' || r.ref || ' is on credit hold and needs a decision.', 'ff_shipment', r.id::text);
      n := n + 1;
    end if;
  end loop;

  for r in select b.id, b.tenant_id, b.booking_ref, (coalesce(b.arrival_date, b.eta::date) + b.free_days_dest) as ends_on
             from public.bookings b
            where b.direction = 'Import' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
              and not b.is_test and b.free_days_dest is not null
              and (coalesce(b.arrival_date, b.eta::date) + b.free_days_dest) between current_date and current_date + 3
              and not exists (select 1 from public.alert_log l where l.kind = 'free_days' and l.key = b.id::text) loop
    insert into public.alert_log (kind, key) values ('free_days', r.id::text) on conflict do nothing;
    if found then
      for v_user in select m.user_id from public.memberships m where m.tenant_id = r.tenant_id and m.role = 'ops' loop
        perform public.enqueue_notification(r.tenant_id, 'alert.free_days', v_user, 'Free days ending ' || r.booking_ref,
          'Free days on ' || r.booking_ref || ' end on ' || to_char(r.ends_on, 'DD Mon YYYY') || '.', 'booking', r.id::text);
      end loop;
      n := n + 1;
    end if;
  end loop;

  -- vendor bills waiting for a decision for more than 3 days
  for r in select vb.id, vb.tenant_id, vb.bill_no, vb.vendor_name from public.vendor_bills vb
            where vb.status = 'Variance' and vb.created_at < now() - interval '3 days'
              and not exists (select 1 from public.alert_log l where l.kind = 'vendor_bill_pending' and l.key = vb.id::text) loop
    insert into public.alert_log (kind, key) values ('vendor_bill_pending', r.id::text) on conflict do nothing;
    if found then
      perform public.notify_decision_makers(r.tenant_id, 'alert.vendor_bill_pending', 'Vendor bill waiting for a decision',
        'Vendor bill ' || r.bill_no || coalesce(' from ' || r.vendor_name, '') || ' has been waiting for approval more than 3 days.', 'vendor_bill', r.id::text);
      n := n + 1;
    end if;
  end loop;

  -- CSC plate expired or expiring within 30 days, and leases ending within 30 days
  for r in select c.id, c.tenant_id, c.container_no, 'csc_expiry'::text as kind, c.csc_expiry as due from public.containers c
            where c.csc_expiry is not null and c.csc_expiry <= current_date + 30
           union all
           select c.id, c.tenant_id, c.container_no, 'lease_end', c.lease_end from public.containers c
            where c.lease_end is not null and c.lease_end between current_date and current_date + 30 loop
    if not exists (select 1 from public.alert_log l where l.kind = r.kind and l.key = r.id::text || ':' || r.due::text) then
      insert into public.alert_log (kind, key) values (r.kind, r.id::text || ':' || r.due::text) on conflict do nothing;
      for v_user in select m.user_id from public.memberships m where m.tenant_id = r.tenant_id and m.role in ('mnr', 'admin') loop
        perform public.enqueue_notification(r.tenant_id, 'alert.' || r.kind, v_user,
          case r.kind when 'csc_expiry' then 'CSC plate due ' else 'Lease ending ' end || r.container_no,
          case r.kind when 'csc_expiry' then 'The CSC plate of ' else 'The lease of ' end || r.container_no || ' is due on ' || to_char(r.due, 'DD Mon YYYY') || '.',
          'container', r.id::text);
      end loop;
      n := n + 1;
    end if;
  end loop;
  return n;
end $fn$;
revoke all on function public.enqueue_ops_alerts() from public, anon, authenticated;

------------------------------------------------------------ REQ-037 (buckets)
update storage.buckets
   set file_size_limit = 10485760,
       allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
 where id in ('booking-documents', 'party-documents', 'ff-documents', 'mnr-photos', 'company-assets', 'documents');

------------------------------------------------------------ REQ-073
alter table public.bookings add column if not exists msds_path text;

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
end $$;
