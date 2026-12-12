-- Rolled-back proof for 1008 (run from supabase/migrations with psql). A made-up M&R staff member, box and booking; nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql
\i 1002_kl_fleet_status_events.sql
\i 1008_kl_mnr_estimates.sql

-- proof only: a Kinetic M&R staff member (may read and work M&R jobs, no kl.amounts.view tick)
insert into auth.users (id, email, raw_user_meta_data) values ('22222222-2222-2222-2222-222222222222', 'mnr@kl.test', '{"name": "Proof MNR"}');
update public.profiles set status = 'Active', role = 'staff', tenant_id = '346b813c-572d-487a-ba55-e800f04753fd', active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
 where id = '22222222-2222-2222-2222-222222222222';
insert into public.memberships (user_id, tenant_id, role) values ('22222222-2222-2222-2222-222222222222', '346b813c-572d-487a-ba55-e800f04753fd', 'staff');
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd', '22222222-2222-2222-2222-222222222222', k, 'proof 1008'
  from unnest(array['mnr.jobs.view', 'mnr.jobs.use']) k on conflict do nothing;

-- A box back empty from an export booking (proof only: status and the last move put in directly)
insert into public.containers (tenant_id, container_no, size, container_type) values ('346b813c-572d-487a-ba55-e800f04753fd', 'CSQU3054383', '20 FT', 'GP');
insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_name, container_qty, is_test)
values ('346b813c-572d-487a-ba55-e800f04753fd', '', 'nvocc', 'Export', 'Proof MNR customer', 1, true);
insert into public.empty_depots (tenant_id, name) values ('346b813c-572d-487a-ba55-e800f04753fd', 'Proof CFS');
set local session_replication_role = replica;
insert into public.container_events (tenant_id, container_id, event, event_at, booking_id, from_status, to_status)
select c.tenant_id, c.id, 'gate_in_empty', now() - interval '1 day', b.id, 'empty_out', 'empty_returned'
  from public.containers c, public.bookings b where c.container_no = 'CSQU3054383' and b.booking_party_name = 'Proof MNR customer';
set local session_replication_role = origin;
update public.containers set fleet_status = 'empty_returned' where container_no = 'CSQU3054383';

-- ── M&R staff ─────────────────────────────────────────────────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '22222222-2222-2222-2222-222222222222', 'role', 'authenticated')::text, true) as acting_as_mnr_staff;
select public.kl_mnr_open((select id from public.containers where container_no = 'CSQU3054383'), 'Side panel dent, door seal',
  (select id from public.empty_depots where name = 'Proof CFS'), 'EST-1', 'EIR 56107', now() - interval '1 day') is not null as opened;
select 'open job (expect MR-0001)' as check, string_agg(job_no, ', ') as result from public.mnr_estimates;
select 'box surveyed damaged, booking and customer filled (expect damaged / Proof MNR customer)' as check,
  (select fleet_status from public.containers where container_no = 'CSQU3054383') || ' / ' || charge_to_name || ' / booking ' || (returned_on_booking_id is not null) as result
  from public.mnr_estimates where job_no = 'MR-0001';
do $$ begin
  perform public.kl_mnr_open((select id from public.containers where container_no = 'CSQU3054383'), 'Again');
  raise notice 'FAIL: second job opened';
exception when others then raise notice 'second open job refused (expect refused): %', sqlerrm; end $$;
select 'lines set (expect 3)' as check, public.kl_mnr_set_lines((select id from public.mnr_estimates where job_no = 'MR-0001'),
  '[{"repair":"Straighten side panel 0.6 m","code":"PNL-STR","hours":2.5},{"repair":"Replace door gasket, right door","code":"GSK-RPL","hours":1},{"repair":"Paint touch-up","code":"PNT-TCH","hours":1.5,"responsibility":"owner"}]'::jsonb)::text as result;
do $$ begin
  perform public.kl_mnr_set_cost((select id from public.mnr_estimate_lines where code = 'PNL-STR'), 6200);
  raise notice 'FAIL: staff set an amount';
exception when others then raise notice 'staff amount refused (expect refused): %', sqlerrm; end $$;
do $$ begin
  insert into public.mnr_estimate_lines (estimate_id, line_no, repair) select id, 9, 'x' from public.mnr_estimates where job_no = 'MR-0001';
  raise notice 'FAIL: direct insert allowed';
exception when others then raise notice 'direct write refused (expect refused): %', sqlerrm; end $$;
select public.kl_mnr_send_for_approval(id) is not null as sent from public.mnr_estimates where job_no = 'MR-0001';
select 'send to Admin (expect waiting_approval)' as check, stage as result from public.mnr_estimates where job_no = 'MR-0001';
select 'approval payload has no amount (expect lines 3, user 2)' as check, payload::text as result from public.approvals where entity_type = 'repair_estimate' and entity_ref = 'MR-0001';
select 'staff board: total and line amounts null (expect null / null)' as check,
  coalesce(b.total::text, 'null') || ' / ' || coalesce((select max(amount)::text from public.kl_mnr_lines(b.id)), 'null') as result
  from public.kl_mnr_board() b where b.job_no = 'MR-0001';
select 'staff reads cost rows (expect 0)' as check, count(*)::text as result from public.mnr_estimate_line_costs;
reset role;

-- ── Admin ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true) as acting_as_kinetic_admin;
set local role authenticated;
do $$ begin
  perform public.kl_mnr_decide((select id from public.mnr_estimates where job_no = 'MR-0001'), 'approve');
  raise notice 'FAIL: approved without amounts';
exception when others then raise notice 'approve without amounts refused (expect refused): %', sqlerrm; end $$;
select public.kl_mnr_set_cost(id, case code when 'PNL-STR' then 6200 when 'GSK-RPL' then 7100 else 5100 end) from public.mnr_estimate_lines where code in ('PNL-STR','GSK-RPL','PNT-TCH');
select 'admin board total (expect 18400, user 13300)' as check, b.total::text || ', user ' || b.user_total::text as result from public.kl_mnr_board() b where b.job_no = 'MR-0001';
select public.kl_mnr_decide(id, 'revise', 'Gasket is a repair, not a replace') from public.mnr_estimates where job_no = 'MR-0001';
select 'ask depot to revise (expect estimate_received v2, approval Rejected)' as check,
  e.stage || ' v' || e.version || ', approval ' || (select status from public.approvals a where a.entity_ref = 'MR-0001' order by requested_at desc limit 1) as result
  from public.mnr_estimates e where e.job_no = 'MR-0001';
reset role;

select set_config('request.jwt.claims', json_build_object('sub', '22222222-2222-2222-2222-222222222222', 'role', 'authenticated')::text, true) as acting_as_mnr_staff;
set local role authenticated;
select public.kl_mnr_set_lines(id, '[{"repair":"Straighten side panel 0.6 m","code":"PNL-STR","hours":2.5},{"repair":"Repair door gasket, right door","code":"GSK-RPR","hours":0.5},{"repair":"Paint touch-up","code":"PNT-TCH","hours":1.5,"responsibility":"owner"}]'::jsonb)
  from public.mnr_estimates where job_no = 'MR-0001';
select public.kl_mnr_send_for_approval(id) is not null from public.mnr_estimates where job_no = 'MR-0001';
reset role;

select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true) as acting_as_kinetic_admin;
set local role authenticated;
select public.kl_mnr_set_cost(id, case code when 'PNL-STR' then 6200 when 'GSK-RPR' then 2400 else 5100 end) from public.mnr_estimate_lines where code in ('PNL-STR','GSK-RPR','PNT-TCH');
-- Approve on the Approvals row itself (as the Approvals page does); the trigger moves the job
update public.approvals set status = 'Approved', decided_by = 'Proof Admin', decided_at = now()
 where entity_type = 'repair_estimate' and entity_ref = 'MR-0001' and status = 'Pending';
select 'approved on Approvals (expect in_repair v2)' as check, stage || ' v' || version as result from public.mnr_estimates where job_no = 'MR-0001';
do $$ begin
  perform public.kl_mnr_set_cost((select id from public.mnr_estimate_lines where code = 'PNL-STR'), 1);
  raise notice 'FAIL: amount changed after approval';
exception when others then raise notice 'amount fixed after approval (expect refused): %', sqlerrm; end $$;
reset role;

select set_config('request.jwt.claims', json_build_object('sub', '22222222-2222-2222-2222-222222222222', 'role', 'authenticated')::text, true) as acting_as_mnr_staff;
set local role authenticated;
select public.kl_mnr_mark_repaired(id, 'Sound at gate-in survey') as next_stage from public.mnr_estimates where job_no = 'MR-0001';
select 'repair passed (expect to_recover, box available)' as check, e.stage || ', box ' || c.fleet_status as result
  from public.mnr_estimates e join public.containers c on c.id = e.container_id where e.job_no = 'MR-0001';
do $$ begin
  perform * from public.kl_mnr_to_recover((select returned_on_booking_id from public.mnr_estimates where job_no = 'MR-0001'));
  raise notice 'FAIL: staff read recovery lines';
exception when others then raise notice 'staff recovery list refused (expect refused): %', sqlerrm; end $$;
reset role;

select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true) as acting_as_kinetic_admin;
select 'to recover lines (expect 2 user lines, 8600)' as check, count(*) || ' lines, ' || sum(amount) as result
  from public.kl_mnr_to_recover((select returned_on_booking_id from public.mnr_estimates where job_no = 'MR-0001'));
-- A KLDN on the booking with the line "M&R MR-0001 ..." links the job; paying it closes the job
insert into public.invoices (tenant_id, series, type, doc_kind, status, booking_id, currency, grand_total, erp_ref)
select tenant_id, 'KLDN', 'AR', 'Debit Note', 'Issued', returned_on_booking_id, 'INR', 8600, 'KLDN2627000001' from public.mnr_estimates where job_no = 'MR-0001';
insert into public.invoice_lines (invoice_id, line_no, particulars, qty, rate, currency, tenant_id)
select id, 1, 'M&R MR-0001 CSQU3054383: Side panel dent, door seal', 1, 8600, 'INR', tenant_id from public.invoices where erp_ref = 'KLDN2627000001';
select 'linked (expect KLDN2627000001, still to_recover)' as check, b.recovery_invoice || ', ' || b.stage as result from public.kl_mnr_board() b where b.job_no = 'MR-0001';
update public.invoices set paid_at = now(), paid_approved_by = 'Proof Admin' where erp_ref = 'KLDN2627000001';
select 'paid closes it (expect closed / Recovered)' as check, stage || ' / ' || close_note as result from public.mnr_estimates where job_no = 'MR-0001';

-- A job charged to Kinetic closes as Kinetic's cost when the repair passes
update public.containers set fleet_status = 'empty_returned' where container_no = 'CSQU3054383';
select public.kl_mnr_open((select id from public.containers where container_no = 'CSQU3054383'), 'Reefer unit alarm', null, null, null, null, 'kinetic') is not null;
select public.kl_mnr_set_lines(id, '[{"repair":"Check reefer controller","hours":1}]'::jsonb) from public.mnr_estimates where job_no = 'MR-0002';
select public.kl_mnr_send_for_approval(id) is not null from public.mnr_estimates where job_no = 'MR-0002';
select public.kl_mnr_set_cost(l.id, 3150) from public.mnr_estimate_lines l join public.mnr_estimates e on e.id = l.estimate_id where e.job_no = 'MR-0002';
select public.kl_mnr_decide(id, 'approve') from public.mnr_estimates where job_no = 'MR-0002';
select public.kl_mnr_mark_repaired(id) as next_stage from public.mnr_estimates where job_no = 'MR-0002';
select 'Kinetic cost job (expect closed / Kinetic''s cost)' as check, stage || ' / ' || close_note as result from public.mnr_estimates where job_no = 'MR-0002';

-- Someone with no M&R ticks reads nothing
select set_config('request.jwt.claims', json_build_object('sub', '33333333-3333-3333-3333-333333333333', 'role', 'authenticated')::text, true) as acting_as_stranger;
set local role authenticated;
select 'stranger reads jobs (expect 0)' as check, count(*)::text as result from public.mnr_estimates;
do $$ begin
  perform * from public.kl_mnr_board();
  raise notice 'FAIL: stranger read the board';
exception when others then raise notice 'stranger board refused (expect refused): %', sqlerrm; end $$;
reset role;

rollback;
