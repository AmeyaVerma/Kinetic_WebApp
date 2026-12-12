-- Rolled-back proof for 1005 (run from supabase/migrations with psql). Made-up boxes and bookings; nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql
\i 1002_kl_fleet_status_events.sql
\i 1004_kl_booking_boxes_cro_status.sql
\i 1005_kl_dnd.sql

select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_kinetic_admin
  from public.memberships m join public.profiles p on p.id = m.user_id
 where m.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by p.name limit 1;

select 'seeded tariffs (expect 4)' as check, count(*)::text as result from public.dnd_tariffs where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';

-- EXPORT: CRO with 7 free days, picked up 12 days ago (13 days used counting today) = 6 chargeable days at the 1st week 20' rate 30
insert into public.containers (tenant_id, container_no, size, container_type) values ('346b813c-572d-487a-ba55-e800f04753fd', 'CSQU3054383', '20 FT', 'GP');
insert into public.container_events (container_id, event, event_at) select id, 'on_hire', now() - interval '20 days' from public.containers where container_no = 'CSQU3054383';
insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_name, container_qty, is_test)
values ('346b813c-572d-487a-ba55-e800f04753fd', '', 'nvocc', 'Export', 'Proof export', 1, true);
update public.bookings set depot_id = (select id from public.empty_depots where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' order by name limit 1)
 where booking_party_name = 'Proof export';
select 'issue CRO with 7 free days' as check, public.kl_issue_cro(id, '20GP', 1, null, current_date + 3, null, 7) is not null as result from public.bookings where booking_party_name = 'Proof export';
select 'allocate' as check, public.kl_allocate_box(id, 'CSQU3054383') is not null as result from public.bookings where booking_party_name = 'Proof export';
select 'pick-up 12 days ago' as check, public.kl_pickup_box(id, 'CSQU3054383', null, now() - interval '12 days') is not null as result from public.bookings where booking_party_name = 'Proof export';
select 'clock (expect used 13, free 7, over 6)' as check, 'used ' || days_used || ', free ' || free_days || ', over ' || chargeable_days as result
  from public.kl_box_clock((select id from public.bookings where booking_party_name = 'Proof export'));
select 'accrued (expect 180 = 6 x 30)' as check, public.kl_dnd_amount(b.id, c.id, current_date - 30, current_date)::text as result
  from public.bookings b, public.containers c where b.booking_party_name = 'Proof export' and c.container_no = 'CSQU3054383';

select public.kl_raise_detention(b.id, c.id, public.kl_local_date(now()) - 2) is not null as raised_up_to_2_days_ago
  from public.bookings b, public.containers c where b.booking_party_name = 'Proof export' and c.container_no = 'CSQU3054383';
select public.kl_raise_detention(b.id, c.id) is not null as raised_the_rest
  from public.bookings b, public.containers c where b.booking_party_name = 'Proof export' and c.container_no = 'CSQU3054383';
select 'bills (expect 4 days 120, then 2 days 60)' as check, string_agg(chargeable_days || ' days ' || amount, ', ' order by billed_from) as result
  from public.dnd_billing where status = 'draft';
do $$ begin
  perform public.kl_raise_detention(b.id, c.id) from public.bookings b, public.containers c where b.booking_party_name = 'Proof export' and c.container_no = 'CSQU3054383';
  raise notice 'FAIL: same days billed twice';
exception when others then raise notice 'OK: billing the same days again refused (%)', sqlerrm; end $$;
do $$ begin
  insert into public.dnd_billing (booking_id, container_id, billed_from, billed_to, chargeable_days, amount)
  select b.id, c.id, current_date - 3, current_date - 3, 1, 30 from public.bookings b, public.containers c where b.booking_party_name = 'Proof export' and c.container_no = 'CSQU3054383';
  raise notice 'FAIL: overlapping range accepted';
exception when others then raise notice 'OK: overlapping range refused by the exclusion constraint (%)', sqlerrm; end $$;

select 'board row (expect billed to today, 0 unbilled days)' as check, container_no || ' billed to ' || billed_to || ', unbilled days ' || unbilled_days as result
  from public.kl_dnd_board() where customer = 'Proof export';

-- Waiver: ask 3 days, approve, free days become 10
select 'ask waiver' as check, public.kl_request_dnd_waiver(b.id, c.id, 3, 'Port congestion') is not null as result
  from public.bookings b, public.containers c where b.booking_party_name = 'Proof export' and c.container_no = 'CSQU3054383';
select 'approval payload has no amount' as check, (payload ? 'amount')::text || ' / ' || payload::text as result from public.approvals where entity_type = 'dnd_waiver' and status = 'Pending';
do $$ begin
  perform public.kl_request_dnd_waiver(b.id, c.id, 2, 'Again') from public.bookings b, public.containers c where b.booking_party_name = 'Proof export' and c.container_no = 'CSQU3054383';
  raise notice 'FAIL: second waiver accepted while one is pending';
exception when others then raise notice 'OK: second pending waiver refused (%)', sqlerrm; end $$;
-- proof only: the request stands in for a staff member's, so the Admin may decide it
update public.approvals set requested_by = 'Proof staff', requested_by_user = null where entity_type = 'dnd_waiver' and status = 'Pending';
update public.approvals set status = 'Approved' where entity_type = 'dnd_waiver' and status = 'Pending';
select 'after approval (expect free 10, waived 3, over 3)' as check, 'free ' || free_days || ', waived ' || waived_days || ', over ' || chargeable_days as result
  from public.kl_box_clock((select id from public.bookings where booking_party_name = 'Proof export'));

-- Invoice link: a KLINV line "Detention <box> ..." takes the draft bills
insert into public.invoices (tenant_id, series, type, doc_kind, status, booking_id, currency)
select '346b813c-572d-487a-ba55-e800f04753fd', 'KLINV', 'AR', 'Proforma', 'Draft', id, 'USD' from public.bookings where booking_party_name = 'Proof export';
insert into public.invoice_lines (invoice_id, line_no, particulars, qty, rate, currency, tenant_id)
select i.id, 1, 'Detention CSQU 305438 3, 6 days', 1, 180, 'USD', i.tenant_id from public.invoices i join public.bookings b on b.id = i.booking_id where b.booking_party_name = 'Proof export';
select 'bills linked (expect 2 invoiced)' as check, count(*)::text as result from public.dnd_billing where status = 'invoiced' and invoice_id is not null;
update public.invoices set status = 'Cancelled' where booking_id = (select id from public.bookings where booking_party_name = 'Proof export');
select 'invoice cancelled frees bills (expect 2 draft)' as check, count(*)::text as result from public.dnd_billing where status = 'draft' and invoice_id is null;

-- IMPORT: 14 free days on the booking, discharged 17 days ago (18 days used) = 4 days, billed from slab day 8 (2nd week, 40 each)
insert into public.containers (tenant_id, container_no, size, container_type) values ('346b813c-572d-487a-ba55-e800f04753fd', 'MSCU1234566', '20 FT', 'GP');
insert into public.container_events (container_id, event, event_at) select id, 'on_hire', now() - interval '60 days' from public.containers where container_no = 'MSCU1234566';
update public.containers set fleet_status = 'on_vessel' where container_no = 'MSCU1234566';   -- proof only: skip the voyage
insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_name, container_qty, free_days_dest, is_test)
values ('346b813c-572d-487a-ba55-e800f04753fd', '', 'nvocc', 'Import', 'Proof import', 1, 14, true);
select 'attach import box' as check, public.kl_attach_import_box(id, 'MSCU1234566') is not null as result from public.bookings where booking_party_name = 'Proof import';
insert into public.container_events (container_id, event, event_at, booking_id)
select c.id, 'discharge', now() - interval '17 days', b.id from public.containers c, public.bookings b where c.container_no = 'MSCU1234566' and b.booking_party_name = 'Proof import';
select 'import clock (expect used 18, free 14, over 4, slab base 7)' as check,
       'used ' || days_used || ', free ' || free_days || ', over ' || chargeable_days || ', slab base ' || slab_base_days as result
  from public.kl_box_clock((select id from public.bookings where booking_party_name = 'Proof import'));
select 'import accrued (expect 160 = 4 x 40, 2nd week rate)' as check, public.kl_dnd_amount(b.id, c.id, current_date - 60, current_date)::text as result
  from public.bookings b, public.containers c where b.booking_party_name = 'Proof import' and c.container_no = 'MSCU1234566';
insert into public.container_events (container_id, event, event_at)
select id, 'gate_in_depot', now() - interval '1 day' from public.containers where container_no = 'MSCU1234566';
select 'import clock stops at empty return (expect over 3)' as check, 'end ' || clock_end || ', over ' || chargeable_days as result
  from public.kl_box_clock((select id from public.bookings where booking_party_name = 'Proof import'));

-- Someone without amounts: days yes, money no
select set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true) as acting_as_stranger;
do $$ begin
  perform public.kl_dnd_amount(b.id, c.id, current_date - 30, current_date) from public.bookings b, public.containers c
   where b.booking_party_name = 'Proof export' and c.container_no = 'CSQU3054383';
  raise notice 'FAIL: amount shown without kl_sees_amounts';
exception when others then raise notice 'OK: amount refused (%)', sqlerrm; end $$;
set local role authenticated;
select 'stranger reads no bills (expect 0)' as check, count(*)::text as result from public.dnd_billing;
rollback;
