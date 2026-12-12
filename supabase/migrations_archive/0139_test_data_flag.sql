-- Phase 8: test-data switch (REQ-136, 063).
-- Every record that is only there for testing carries is_test, so the Tracker and
-- the Home counts leave it out, and an Admin can list it for later deletion.
-- Nothing is deleted here. The rows already known to be test data are flagged.

alter table public.bookings        add column if not exists is_test boolean not null default false;
alter table public.ff_shipments    add column if not exists is_test boolean not null default false;
alter table public.invoices        add column if not exists is_test boolean not null default false;
alter table public.parties         add column if not exists is_test boolean not null default false;
alter table public.agents          add column if not exists is_test boolean not null default false;
alter table public.portal_accounts add column if not exists is_test boolean not null default false;

update public.bookings set is_test = true where booking_ref ilike 'TEST-%' or booking_ref = 'KLNVO2627000031';
update public.parties set is_test = true where code ilike 'TEST%' or legal_name ilike 'TEST %' or legal_name ilike 'TEST_%';
update public.agents set is_test = true where name ilike 'TEST%';
update public.invoices set is_test = true
 where invoice_no ilike 'TEST%' or zoho_invoice_id ilike 'ZTEST%' or zoho_invoice_id ilike 'TEST-%'
    or booking_id in (select id from public.bookings where is_test);
update public.portal_accounts set is_test = true
 where user_id in (select id from auth.users where email ilike '%kinetic-test.example' or email ilike 'ameyaverma%');

-- The Tracker view carries the flag.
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
left join lateral (
  select a.changed_at, p.name as actor_name
    from public.audit_log a left join public.profiles p on p.id = a.actor_id
   where a.record_id = b.id order by a.changed_at desc limit 1
) la on true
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
left join lateral (
  select a.changed_at, p.name as actor_name
    from public.audit_log a left join public.profiles p on p.id = a.actor_id
   where a.record_id = f.id order by a.changed_at desc limit 1
) la on true;
grant select on public.tracker_view to authenticated;

-- Admin: what is test data, per kind, for later deletion (nothing is deleted).
create or replace function public.list_test_data()
returns table (kind text, id uuid, label text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then return; end if;
  return query
    select 'booking'::text, b.id, b.booking_ref from public.bookings b where b.is_test and b.tenant_id = public.auth_tenant_id()
    union all select 'shipment', f.id, f.ref from public.ff_shipments f where f.is_test and f.tenant_id = public.auth_tenant_id()
    union all select 'invoice record', i.id, i.invoice_no from public.invoices i where i.is_test and i.tenant_id = public.auth_tenant_id()
    union all select 'party', p.id, coalesce(p.display_name, p.legal_name) from public.parties p where p.is_test
    union all select 'agent', a.id, a.name from public.agents a where a.is_test and a.tenant_id = public.auth_tenant_id()
    union all select 'portal login', pa.id, pa.user_id::text from public.portal_accounts pa where pa.is_test and pa.tenant_id = public.auth_tenant_id()
    order by 1, 3;
end $$;
revoke all on function public.list_test_data() from public, anon;
grant execute on function public.list_test_data() to authenticated;

-- Admin: mark or unmark one record as test data.
create or replace function public.set_test_flag(p_kind text, p_id uuid, p_value boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can change this.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.invoice_change_apply', '1', true);
  if p_kind = 'booking' then update public.bookings set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  elsif p_kind = 'shipment' then update public.ff_shipments set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  elsif p_kind = 'invoice record' then update public.invoices set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  elsif p_kind = 'party' then update public.parties set is_test = p_value where id = p_id;
  elsif p_kind = 'agent' then update public.agents set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  elsif p_kind = 'portal login' then update public.portal_accounts set is_test = p_value where id = p_id and tenant_id = public.auth_tenant_id();
  else raise exception 'Unknown kind.' using errcode = 'restrict_violation';
  end if;
  perform set_config('app.invoice_change_apply', '', true);
end $$;
revoke all on function public.set_test_flag(text, uuid, boolean) from public, anon;
grant execute on function public.set_test_flag(text, uuid, boolean) to authenticated;
