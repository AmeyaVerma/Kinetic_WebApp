-- Rolled-back proof for 1006 (run from supabase/migrations with psql). Made-up boxes and bookings; nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql
\i 1002_kl_fleet_status_events.sql
\i 1004_kl_booking_boxes_cro_status.sql
\i 1005_kl_dnd.sql
\i 1006_kl_bl_do_release.sql

select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_kinetic_admin
  from public.memberships m join public.profiles p on p.id = m.user_id
 where m.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by p.name limit 1;

-- An import booking with one box, discharged 3 days ago, an HBL issued as Original, then an unpaid Tax Invoice raised
insert into public.containers (tenant_id, container_no, size, container_type) values ('346b813c-572d-487a-ba55-e800f04753fd', 'MSCU1234566', '20 FT', 'GP');
insert into public.container_events (container_id, event, event_at) select id, 'on_hire', now() - interval '60 days' from public.containers where container_no = 'MSCU1234566';
update public.containers set fleet_status = 'on_vessel' where container_no = 'MSCU1234566';   -- proof only: skip the voyage
insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_name, consignee, vessel_name, voyage_no, container_qty, free_days_dest, is_test)
values ('346b813c-572d-487a-ba55-e800f04753fd', '', 'nvocc', 'Import', 'Proof DO', 'Proof consignee', 'MV PROOF', '001W', 1, 7, true);
select 'attach import box' as check, public.kl_attach_import_box(id, 'MSCU1234566') is not null as result from public.bookings where booking_party_name = 'Proof DO';
insert into public.container_events (container_id, event, event_at, booking_id)
select c.id, 'discharge', now() - interval '3 days', b.id from public.containers c, public.bookings b where c.container_no = 'MSCU1234566' and b.booking_party_name = 'Proof DO';
insert into public.booking_charges (tenant_id, booking_id, amount) select tenant_id, id, 450 from public.bookings where booking_party_name = 'Proof DO';
-- proof only: the HBL is put in as already issued (the issue gates of main, VGM and charges, are not what 1006 tests)
set local session_replication_role = replica;
insert into public.bls (tenant_id, booking_id, role, bl_type, status, bl_number)
select tenant_id, id, 'House', 'Original', 'Issued', 'KLMTDPROOF1' from public.bookings where booking_party_name = 'Proof DO';
set local session_replication_role = origin;
insert into public.invoices (tenant_id, series, type, doc_kind, status, booking_id, currency, grand_total, made_in_erp)
select '346b813c-572d-487a-ba55-e800f04753fd', 'KLINV', 'AR', 'Tax Invoice', 'Issued', id, 'USD', 450, true from public.bookings where booking_party_name = 'Proof DO';

select 'gate (expect 1 invoice not paid)' as check, public.kl_release_problem(id) as result from public.bookings where booking_party_name = 'Proof DO';
do $$ begin
  perform public.kl_release_bl(l.id) from public.bls l join public.bookings b on b.id = l.booking_id where b.booking_party_name = 'Proof DO';
  raise notice 'FAIL: Original HBL released while unpaid';
exception when others then raise notice 'OK: HBL release refused while unpaid (%)', sqlerrm; end $$;
do $$ begin
  update public.bls set status = 'Released' where booking_id = (select id from public.bookings where booking_party_name = 'Proof DO');
  raise notice 'FAIL: direct update to Released accepted';
exception when others then raise notice 'OK: direct update to Released refused too (%)', sqlerrm; end $$;
select 'board while unpaid (expect Waiting payment, amount 450 for Admin)' as check, state || ', ' || invoice_state || ', ' || coalesce(unpaid_total::text, 'hidden') as result
  from public.kl_do_board() where booking_ref = (select booking_ref from public.bookings where booking_party_name = 'Proof DO');

-- Staff ask an Admin to release before payment
select 'ask release' as check, public.kl_request_release(id, 'Customer pays on 15th, long-standing account') is not null as result from public.bookings where booking_party_name = 'Proof DO';
select 'approval payload has no amount' as check, (payload ? 'amount')::text || ' / ' || payload::text as result from public.approvals where entity_type = 'do_release' and status = 'Pending';
do $$ begin
  perform public.kl_request_release(id, 'Again') from public.bookings where booking_party_name = 'Proof DO';
  raise notice 'FAIL: second release request accepted while one is pending';
exception when others then raise notice 'OK: second pending request refused (%)', sqlerrm; end $$;
update public.approvals set requested_by = 'Proof staff', requested_by_user = null where entity_type = 'do_release' and status = 'Pending';
update public.approvals set status = 'Approved', decided_by = 'Proof Admin' where entity_type = 'do_release' and status = 'Pending';
select 'override written by approval (expect the deciding Admin)' as check, approved_by || ': ' || reason as result
  from public.release_overrides where booking_id = (select id from public.bookings where booking_party_name = 'Proof DO');
select 'gate after approval (expect open)' as check, coalesce(public.kl_release_problem(id), 'open') as result from public.bookings where booking_party_name = 'Proof DO';

-- DO: HBL not released yet, then line DO missing, then issue
do $$ begin
  perform public.kl_issue_do(id, 'Proof CHA', current_date + 5) from public.bookings where booking_party_name = 'Proof DO';
  raise notice 'FAIL: DO issued before the HBL is released';
exception when others then raise notice 'OK: DO refused before HBL release (%)', sqlerrm; end $$;
select public.kl_release_bl(l.id) from public.bls l join public.bookings b on b.id = l.booking_id where b.booking_party_name = 'Proof DO';
select 'HBL now (expect Released/Released)' as check, l.status || '/' || l.lifecycle as result from public.bls l join public.bookings b on b.id = l.booking_id where b.booking_party_name = 'Proof DO';
do $$ begin
  perform public.kl_issue_do(id, 'Proof CHA', current_date + 5) from public.bookings where booking_party_name = 'Proof DO';
  raise notice 'FAIL: DO issued before the line DO came';
exception when others then raise notice 'OK: DO refused before line DO (%)', sqlerrm; end $$;
select public.kl_set_do_check(id, 'line_do_received', true) from public.bookings where booking_party_name = 'Proof DO';
select 'board ready (expect Ready to issue)' as check, state as result from public.kl_do_board() where booking_ref = (select booking_ref from public.bookings where booking_party_name = 'Proof DO');
select 'issue DO (expect <ref>-D01)' as check, public.kl_issue_do(id, 'Proof CHA', current_date + 5, 'JNPT CT') as result from public.bookings where booking_party_name = 'Proof DO';
select 'booking DO fields filled' as check, do_number || ' to ' || do_to || ' till ' || do_valid_upto as result from public.bookings where booking_party_name = 'Proof DO';
select 'DO boxes and override flag' as check, array_to_string(boxes, ',') || ' override=' || released_by_override as result from public.kl_delivery_orders where voided_at is null;
select 'reissue (expect -D02, D01 voided)' as check, public.kl_issue_do(id, 'Proof CHA 2', current_date + 7) as result from public.bookings where booking_party_name = 'Proof DO';
select 'live DOs (expect 1)' as check, count(*)::text as result from public.kl_delivery_orders where voided_at is null;
select 'board issued (expect Issued, D02)' as check, state || ' ' || do_no as result from public.kl_do_board() where booking_ref = (select booking_ref from public.bookings where booking_party_name = 'Proof DO');

-- RLS: a stranger reads nothing and cannot write
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true) as acting_as_stranger;
select 'stranger reads DOs (expect 0)' as check, count(*)::text as result from public.kl_delivery_orders;
do $$ begin
  insert into public.kl_do_checks (booking_id, tenant_id) select id, tenant_id from public.bookings limit 1;
  raise notice 'FAIL: stranger wrote a DO check';
exception when others then raise notice 'OK: stranger cannot write (%)', sqlerrm; end $$;
do $$ begin
  perform public.kl_do_board();
  raise notice 'FAIL: stranger read the DO board';
exception when others then raise notice 'OK: DO board refused to a stranger (%)', sqlerrm; end $$;
reset role;

rollback;
