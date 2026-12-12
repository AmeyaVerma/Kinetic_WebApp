-- Rolled-back proof for 1004 (run from supabase/migrations with psql). Made-up box and booking; nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql
\i 1002_kl_fleet_status_events.sql
\i 1004_kl_booking_boxes_cro_status.sql

select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_kinetic_admin
  from public.memberships m join public.profiles p on p.id = m.user_id
 where m.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by p.name limit 1;

insert into public.containers (tenant_id, container_no, size, container_type) values ('346b813c-572d-487a-ba55-e800f04753fd', 'CSQU3054383', '20 FT', 'GP');
insert into public.container_events (container_id, event, event_at) select id, 'on_hire', now() - interval '3 hours' from public.containers where container_no = 'CSQU3054383';
insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_name, container_qty, is_test)
values ('346b813c-572d-487a-ba55-e800f04753fd', '', 'nvocc', 'Export', 'Proof customer', 1, true);
update public.bookings set depot_id = (select id from public.empty_depots where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' order by name limit 1)
 where booking_party_name = 'Proof customer';
select 'booking numbered by 1000 (expect KLNVO…)' as check, booking_ref as result from public.bookings where booking_party_name = 'Proof customer';
select 'status before anything (expect Booked)' as check, public.kl_booking_status(id) as result from public.bookings where booking_party_name = 'Proof customer';

select 'allocate' as check, public.kl_allocate_box(id, 'csqu 305438 3') is not null as result from public.bookings where booking_party_name = 'Proof customer';
do $$ begin
  perform public.kl_allocate_box(id, 'CSQU3054383') from public.bookings where booking_party_name = 'Proof customer';
  raise notice 'FAIL: same box allocated twice';
exception when others then raise notice 'OK: second allocation refused (%)', sqlerrm; end $$;

do $$ begin
  perform public.kl_pickup_box(id, 'CSQU3054383', null, now() - interval '2 hours') from public.bookings where booking_party_name = 'Proof customer';
  raise notice 'FAIL: pick-up accepted with no CRO';
exception when others then raise notice 'OK: pick-up without CRO refused (%)', sqlerrm; end $$;

select 'issue CRO' as check, public.kl_issue_cro(id, '20GP', 1, null, current_date + 3, 'Proof transporter') is not null as result from public.bookings where booking_party_name = 'Proof customer';
select 'status (expect CRO issued)' as check, public.kl_booking_status(id) as result from public.bookings where booking_party_name = 'Proof customer';
select 'reissue CRO as version 2' as check, public.kl_issue_cro(id, '20GP', 1, null, current_date + 5) is not null as result from public.bookings where booking_party_name = 'Proof customer';
select 'CRO versions (expect 1 void, 2 live)' as check, string_agg(version || ':' || case when voided_at is null then 'live' else 'void' end || ':' || cro_no, ', ' order by version) as result
  from public.cro_documents where booking_id = (select id from public.bookings where booking_party_name = 'Proof customer');

select 'pick-up' as check, public.kl_pickup_box(id, 'CSQU3054383', null, now() - interval '2 hours', 'EIR 123') is not null as result from public.bookings where booking_party_name = 'Proof customer';
select 'box after pick-up (expect empty_out, booking set)' as check, fleet_status || ' / ' || (current_booking_id is not null)::text as result from public.containers where container_no = 'CSQU3054383';
select 'status (expect Empty out)' as check, public.kl_booking_status(id) as result from public.bookings where booking_party_name = 'Proof customer';

insert into public.container_events (container_id, event, event_at) select id, 'gate_in_port', now() - interval '1 hour' from public.containers where container_no = 'CSQU3054383';
select 'status (expect Gated in)' as check, public.kl_booking_status(id) as result from public.bookings where booking_party_name = 'Proof customer';
select 'list helper' as check, row_to_json(s)::text as result from public.kl_booking_statuses(array(select id from public.bookings where booking_party_name = 'Proof customer')) s;

-- RKS bookings are refused
do $$ begin
  perform public.kl_allocate_box(b.id, 'CSQU3054383') from public.bookings b where b.tenant_id <> '346b813c-572d-487a-ba55-e800f04753fd' limit 1;
  raise notice 'checked: RKS booking (not visible to a Kinetic session, or refused)';
exception when others then raise notice 'OK: non-Kinetic booking refused (%)', sqlerrm; end $$;
rollback;
