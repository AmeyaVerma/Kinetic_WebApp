-- 3752 to 3756 and 3758: decisions are not forged; the agent's account holds every House BL and every booking; one stage, one list of papers; the CRO takes its depot along.
-- LOCAL copy with every migration; rolled back.   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/kinetic/last-check-db.sql
\set QUIET 1
begin;
create function pg_temp.eq(what text, got text, want text) returns void language plpgsql as $$ begin if got is distinct from want then raise exception '%: got %, wanted %', what, coalesce(got, 'nothing'), want; end if; end $$;
create function pg_temp.be(u uuid, t uuid default '346b813c-572d-487a-ba55-e800f04753fd') returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true); update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.said(q text) returns text language plpgsql as $$ begin execute q; return 'done'; exception when others then return sqlerrm; end $$;
create function pg_temp.has(what text, got text, part text) returns void language plpgsql as $$ begin if coalesce(got, '') !~* part then raise exception '%: got %, wanted something with %', what, coalesce(got, 'nothing'), part; end if; end $$;
do $$ declare
  k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; chi uuid := '0137b53c-1264-43df-82ca-938a564fc977'; dha uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8';
  x1 uuid := gen_random_uuid(); x2 uuid := gen_random_uuid(); x3 uuid := gen_random_uuid(); x4 uuid := gen_random_uuid(); ag uuid := gen_random_uuid(); ag2 uuid := gen_random_uuid(); dep uuid := gen_random_uuid();
  l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid(); m date := (date_trunc('month', (now() at time zone 'Asia/Kolkata')) - interval '2 months')::date;
  t uuid; r text; j jsonb; a uuid; s uuid; s2 uuid; i uuid; me text;
begin
  -- 1. a decision cannot be written by somebody else: insert, a name on a waiting one, a decided one turned round. At every company
  foreach t in array array[k, rks] loop
    perform pg_temp.be(chi, t);
    foreach r in array array['repair_estimate', 'booking_hold', 'discount'] loop
      perform pg_temp.has(r || ' written as approved', pg_temp.said(format($q$insert into approvals (entity_type, entity_id, status, decided_by, summary, requested_by) values (%L, 'x', 'Approved', 'Somebody Else', 'x', 'x')$q$, r)), 'starts as waiting');
      perform pg_temp.has(r || ' waiting, with a name', pg_temp.said(format($q$insert into approvals (entity_type, entity_id, decided_by, summary, requested_by) values (%L, 'x', 'Somebody Else', 'x', 'x')$q$, r)), 'starts as waiting');
    end loop;
  end loop;
  perform pg_temp.be(chi); select name into me from profiles where id = chi; i := gen_random_uuid();
  perform pg_temp.eq('an ordinary request is taken', pg_temp.said(format($q$insert into approvals (id, entity_type, entity_id, summary, requested_by) values (%L, 'leave_request', gen_random_uuid(), 'x', %L)$q$, i, me)), 'done');
  perform pg_temp.has('a name on it', pg_temp.said(format($q$update approvals set decided_by = 'Somebody Else' where id = %L$q$, i)), 'Only the decision');
  perform pg_temp.eq('taking it back', pg_temp.said(format($q$update approvals set status = 'Rejected', reject_reason = 'not needed', decided_by = %L where id = %L$q$, me, i)), 'done');
  perform pg_temp.has('turned round', pg_temp.said(format($q$update approvals set status = 'Approved', decided_by = 'Somebody Else' where id = %L$q$, i)), 'decided already');
  -- what was asked cannot be exchanged under a decision; who asked stays; the page that writes the same decision once more is not refused and changes nothing. At every company
  foreach t in array array[k, rks] loop
    i := gen_random_uuid(); perform pg_temp.be(chi, t);
    perform pg_temp.eq('asked', pg_temp.said(format($q$insert into approvals (id, entity_type, entity_id, summary, requested_by) values (%L, 'master_addition', gen_random_uuid(), 'x', %L)$q$, i, me)), 'done');
    perform pg_temp.has('another name as the one who asked', pg_temp.said(format($q$update approvals set requested_by = 'Somebody Else' where id = %L$q$, i)), 'Who asked');
    perform pg_temp.be(sid, t);
    perform pg_temp.has('decided and exchanged in one', pg_temp.said(format($q$update approvals set status = 'Approved', entity_type = 'sanctions_check' where id = %L$q$, i)), 'does not change what was asked');
    perform pg_temp.eq('approved', pg_temp.said(format($q$update approvals set status = 'Approved' where id = %L$q$, i)), 'done');
    select to_jsonb(p)::text into r from approvals p where p.id = i;
    perform pg_temp.eq('the page says it once more', pg_temp.said(format($q$update approvals set status = 'Approved', decided_by = (select name from profiles where id = %L), reject_reason = null, decided_at = now() + interval '1 minute' where id = %L$q$, sid, i)), 'done');
    perform pg_temp.has('another name on it', pg_temp.said(format($q$update approvals set decided_by = 'Somebody Else' where id = %L$q$, i)), 'decided already');
    perform pg_temp.be(chi, t);
    foreach me in array array['entity_type = ''sanctions_check''', 'entity_id = gen_random_uuid()::text', 'summary = ''y''', 'payload = ''{"a":1}''', 'requested_by = ''Somebody Else''', 'entity_ref = ''X-1'''] loop
      perform pg_temp.has('exchanged after: ' || me, pg_temp.said(format('update approvals set %s where id = %L', me, i)), 'decided already'); end loop;
    select name into me from profiles where id = chi;
    reset role; perform pg_temp.eq('it stands as it was decided', (select to_jsonb(p)::text from approvals p where p.id = i), r);
  end loop;
  perform pg_temp.be(chi);
  perform pg_temp.has('a BL past its own page', pg_temp.said($q$insert into approvals (entity_type, entity_id, summary, requested_by) values ('bl_draft_to_real', 'x', 'x', 'x')$q$), 'from the BL itself');
  reset role;

  set local session_replication_role = replica;
  insert into agents (id, tenant_id, name, code, country, status) values (ag, k, 'Sample Gulf Agency', 'SGX', 'United Arab Emirates', 'Active'), (ag2, k, 'Sample Oman Agency', 'SOX', 'Oman', 'Active');
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, etd, container_type, container_qty, workflow_status, freight_terms, pod_agent_id, origin_agent_id, cross_trade, booking_party_name) values
    (x1, k, 'TCHK-1', 'nvocc', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', m + 3, m + 9, '20GP', 2, 'Booked', 'Prepaid', ag, null, false, 'Sample Exports'),
    (x2, k, 'TCHK-2', 'nvocc', 'Export', 'SOHAR', 'JEBEL ALI', m + 4, m + 9, '20GP', 1, 'Booked', 'Collect', ag, ag2, true, 'Sample Exports'),
    (x3, k, 'TCHK-3', 'nvocc', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', m + 5, m + 9, '20GP', 1, 'Booked', 'Prepaid', ag, null, false, 'Sample Exports'),
    (x4, k, 'TCHK-4', 'nvocc', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', current_date - 200, now() - interval '190 days', '20GP', 2, 'Booked', 'Prepaid', null, null, false, 'Sample Exports');
  insert into booking_charges (tenant_id, booking_id, charge_name, type, amount, currency) values (k, x2, 'Ocean freight', 'sell', 600, 'USD');
  insert into bls (id, tenant_id, booking_id, role, bl_number, bl_type, status, current_fields) values (l1, k, x1, 'House', 'TCHKBL1', 'Surrender', 'Issued', '{}'), (l2, k, x1, 'House', 'TCHKBL2', 'Original', 'Issued', '{}');
  insert into containers (id, tenant_id, container_no, size, container_type, fleet_status) values (b1, k, 'TESU0000501', '20', '20GP', 'on_vessel'), (b2, k, 'TESU0000502', '20', '20GP', 'on_vessel');
  insert into booking_containers (tenant_id, booking_id, container_id, size_group) values (k, x4, b1, '20GP'), (k, x4, b2, '20GP');
  insert into container_activity_marks (tenant_id, booking_id, container_no, key, completed_at) select k, x4, c, 'vessel_sailed', now() - interval '189 days' from unnest(array['TESU0000501', 'TESU0000502']) c;
  insert into empty_depots (id, tenant_id, name) values (dep, k, 'Sample Depot');
  set local session_replication_role = origin;

  -- 2. a charge and a commission per BL count both House BLs, one that is cancelled does not
  perform pg_temp.be(sid);
  a := kl_agreement_save(jsonb_build_object('agent_id', ag, 'port', 'JEBEL ALI', 'valid_from', m - 60, 'currency', 'USD', 'commission_basis', 'per_bl', 'commission_value', 10, 'commission_scope', 'all_port_bookings', 'charges',
    '[{"direction":"Export","charge_name":"DO fee","rate_bl":90,"currency":"USD","collected_by":"agent","kinetic_share_pct":50,"agent_share_pct":50}]'::jsonb)); perform kl_agreement_activate(a);
  a := kl_agreement_save(jsonb_build_object('agent_id', ag2, 'port', 'SOHAR', 'valid_from', m - 60, 'currency', 'USD', 'charges', '[{"direction":"Import","charge_name":"Seal","rate_bl":5,"currency":"USD","collected_by":"kinetic","kinetic_share_pct":100}]'::jsonb)); perform kl_agreement_activate(a);
  perform pg_temp.has('an agreement of an old page', pg_temp.said(format($q$select kl_agreement_save('{"agent_id":"%s","port":"JEBEL ALI","valid_from":"2030-01-01","charges":[{"charge_name":"THC","rate_20":100}]}')$q$, ag)), 'Reload the page');
  perform pg_temp.has('the signed file of an old page', pg_temp.said(format($q$select kl_agreement_save('{"agent_id":"%s","port":"JEBEL ALI","valid_from":"2030-01-01","signed_copy_name":"signed.pdf"}')$q$, ag)), 'Reload the page');
  reset role; set local session_replication_role = replica; update bookings set is_test = true where id in (x2, x3); set local session_replication_role = origin; perform pg_temp.be(sid);
  s := kl_settlement_open(ag, m); perform kl_settlement_build(s);
  perform pg_temp.eq('DO fee for two BLs', (select agent_collected::float || ' / ' || kinetic_due::float || ' ' || what from kl_settlement_lines where settlement_id = s and booking_id = x1 and kind = 'local_charge'), '180 / 90 DO fee, 2 BLs');
  perform pg_temp.eq('commission for two BLs', (select agent_due::float::text from kl_settlement_lines where settlement_id = s and booking_id = x1 and kind = 'commission'), '20');

  -- a draft that is left over beside issued ones, and a BL that is cancelled without a date, are not charged; while none is issued the drafts count
  reset role; set local session_replication_role = replica;
  insert into bls (tenant_id, booking_id, role, bl_number, bl_type, status, current_fields) values (k, x1, 'House', 'TCHKBL3', 'Draft', 'Draft', '{}'), (k, x1, 'House', 'TCHKBL4', 'Original', 'Cancelled', '{}');
  perform pg_temp.eq('two are issued, one is a draft, one is cancelled', _kl_soa_bls(x1)::text, '2');
  update bls set status = 'Draft' where id in (l1, l2); perform pg_temp.eq('all three are drafts still', _kl_soa_bls(x1)::text, '3'); update bls set status = 'Issued' where id in (l1, l2);
  set local session_replication_role = origin; perform pg_temp.be(sid);
  perform kl_settlement_build(s);
  perform pg_temp.eq('the statement stays at two BLs', (select what from kl_settlement_lines where settlement_id = s and booking_id = x1 and kind = 'local_charge'), 'DO fee, 2 BLs');
  reset role; set local session_replication_role = replica; delete from bls where bl_number in ('TCHKBL3', 'TCHKBL4'); set local session_replication_role = origin; perform pg_temp.be(sid);

  -- 3. the month is settled; a booking that came later is not "settled" with it, and the next statement takes it along
  perform kl_settlement_send(s); perform kl_settlement_finalise(s); perform kl_settlement_record_payment(s, 70, current_date, 'TT TEST'); reset role;
  perform pg_temp.eq('it is settled', (select status from kl_settlements where id = s), 'settled');
  set local session_replication_role = replica; update bookings set is_test = false where id in (x2, x3); set local session_replication_role = origin;
  perform pg_temp.eq('the booking on the statement does not wait for the agent', (select (array_to_string(blockers, '|') ~ 'agent')::text from _kl_close_state(x1)), 'false');
  perform pg_temp.has('the late one does', (select array_to_string(blockers, '|') from _kl_close_state(x3)), 'was settled without this booking');
  perform pg_temp.has('the agent who holds our freight too', (select array_to_string(blockers, '|') from _kl_close_state(x2)), 'was settled without this booking');
  -- the other agent of the cross trade has nothing to settle. His statement would have no lines and could never be sent, so he holds the booking only while its month runs
  perform pg_temp.eq('nothing with him', (select count(*)::text from _kl_close_state(x2) z, unnest(z.blockers) q where q ~ 'agent'), '1');
  set local session_replication_role = replica; update bookings set booking_date = kl_local_date(now()) where id = x2; set local session_replication_role = origin;
  perform pg_temp.has('while the month runs he does', (select array_to_string(blockers, '|') from _kl_close_state(x2)), 'is not settled');
  set local session_replication_role = replica; update bookings set booking_date = m + 4 where id = x2; set local session_replication_role = origin;
  perform pg_temp.be(sid); s2 := kl_settlement_open(ag, (m + interval '1 month')::date); perform kl_settlement_build(s2); reset role;
  perform pg_temp.eq('both are on the next statement, the first is not again', (select string_agg(distinct b.booking_ref, ' ' order by b.booking_ref) from kl_settlement_lines l join bookings b on b.id = l.booking_id where l.settlement_id = s2 and b.booking_ref like 'TCHK%'), 'TCHK-2 TCHK-3');
  perform pg_temp.eq('with the freight he holds', (select kinetic_due::float::text from kl_settlement_lines where settlement_id = s2 and booking_id = x2 and kind = 'freight_collect'), '600');
  update kl_settlements set status = 'settled', settled_at = now() where id = s2;
  perform pg_temp.eq('then it may close', (select (array_to_string(blockers, '|') ~ 'agent')::text from _kl_close_state(x2)), 'false');
  perform pg_temp.be(chi);
  perform pg_temp.has('the tick by the staff', pg_temp.said(format($q$insert into booking_milestones (tenant_id, booking_id, key, completed_at) values (%L, %L, 'lc_agent_soa', now())$q$, k, x3)), 'Only an Admin');
  perform pg_temp.eq('another step by the staff', pg_temp.said(format($q$insert into booking_milestones (tenant_id, booking_id, key, completed_at) values (%L, %L, 'lc_carrier_confirmed', now())$q$, k, x3)), 'done');
  perform pg_temp.has('turned into it', pg_temp.said(format($q$update booking_milestones set key = 'lc_agent_soa' where booking_id = %L and key = 'lc_carrier_confirmed'$q$, x3)), 'Only an Admin');
  perform pg_temp.be(sid); perform pg_temp.eq('by an Admin', pg_temp.said(format($q$insert into booking_milestones (tenant_id, booking_id, key, completed_at) values (%L, %L, 'lc_agent_soa', now())$q$, k, x3)), 'done');
  perform pg_temp.be(chi); perform pg_temp.has('taken off by the staff', pg_temp.said(format($q$delete from booking_milestones where booking_id = %L and key = 'lc_agent_soa'$q$, x3)), 'Only an Admin'); reset role;
  perform pg_temp.eq('an Admin''s tick passes', (select (array_to_string(blockers, '|') ~ 'agent')::text from _kl_close_state(x3)), 'false');

  -- 4. the stage: both House BLs, or none
  set local session_replication_role = replica; update bls set booking_id = x4 where id in (l1, l2); set local session_replication_role = origin;
  perform pg_temp.eq('one of two is out', (select stage || '/' || status from _kl_stages(k, array[x4])), 'Sailed/Sailed');
  perform pg_temp.has('and closing says so', (select array_to_string(waits, '|') from _kl_close_state(x4)), 'House BL is not marked released');
  set local session_replication_role = replica; update bls set status = 'Released' where id = l2; set local session_replication_role = origin;
  perform pg_temp.eq('both are out', (select stage from _kl_stages(k, array[x4])), 'BL released');
  set local session_replication_role = replica; update bls set status = 'Draft', bl_type = 'Original' where id in (l1, l2); set local session_replication_role = origin;
  -- a booking that sailed 190 days ago is on Home's list, and My work has the day
  perform pg_temp.be(chi);
  perform pg_temp.eq('Home does not leave it out', (select step from kl_home_steps() where booking_ref = 'TCHK-4'), 'prealert');
  j := kl_my_work(); perform pg_temp.eq('the day it sailed', (select x ->> 'sailed' from jsonb_array_elements(j -> 'rows') x where x ->> 'ref' = 'TCHK-4'), kl_local_date(now() - interval '189 days')::text);

  -- 5. cross trade: no shipping bill; an export still needs it
  reset role; j := _kl_docs_missing(x2); perform pg_temp.eq('cross trade', (j ->> 'docs' ~ 'SB|LEO|Shipping')::text, 'false'); perform pg_temp.eq('export', (_kl_docs_missing(x1) ->> 'docs' ~ 'SB copy')::text, 'true');
  perform pg_temp.be(chi); perform pg_temp.eq('the top knows it', (kl_booking_glance(x2) ->> 'cross') || (kl_booking_glance(x1) ->> 'cross'), 'truefalse');

  -- 6. VGM and CRO done on Container info are done on the Lifecycle, only when every container is
  perform pg_temp.eq('no weight yet', (kl_booking_glance(x4) -> 'auto' ? 'lc_vgm')::text, 'false'); reset role;
  insert into booking_vgm (tenant_id, booking_id, container_no, weight_kg, method, declared_by) values (k, x4, 'TESU0000501', 21000, 'Method 1 (weighed)', 'Sample');
  perform pg_temp.be(chi); perform pg_temp.eq('one of two', (kl_booking_glance(x4) -> 'auto' ? 'lc_vgm')::text, 'false'); reset role;
  insert into booking_vgm (tenant_id, booking_id, container_no, weight_kg, method, declared_by) values (k, x4, 'TESU0000502', 21000, 'Method 1 (weighed)', 'Sample');
  perform pg_temp.be(chi); perform pg_temp.eq('both', kl_booking_glance(x4) -> 'auto' ->> 'lc_vgm', kl_local_date(now())::text);
  -- the containers person issues the CRO with a depot the booking did not have
  perform pg_temp.be(dha); perform pg_temp.eq('CRO with its depot', pg_temp.said(format('select kl_issue_cro(%L, %L, 1, %L, current_date + 9)', x1, '20GP', dep)), 'done');
  reset role; perform pg_temp.eq('it is on the booking', (select (depot_id = dep)::text from bookings where id = x1), 'true');
  perform pg_temp.be(chi); perform pg_temp.eq('one of two containers', (kl_booking_glance(x1) -> 'auto' ? 'cro_issued')::text, 'false');
  perform kl_issue_cro(x1, '20GP', 2, null, current_date + 9); perform pg_temp.eq('all of them', kl_booking_glance(x1) -> 'auto' ->> 'cro_issued', kl_local_date(now())::text);
  -- issued again for another depot: the same containers, not more of them. A CRO for the other size makes it complete
  reset role; update bookings set container_qty = 4 where id = x1; insert into empty_depots (id, tenant_id, name) values (i, k, 'TEST YARD OTHER'); perform pg_temp.be(sid); -- 4075: above the booking only an Admin, with a reason
  perform kl_issue_cro(x1, '20GP', 2, i, current_date + 9, null, null, 'Named at a second depot');
  perform pg_temp.eq('2 of 4, named at two depots', (select count(*) from cro_documents where booking_id = x1 and voided_at is null) || ' open, all covered ' || (kl_booking_glance(x1) -> 'auto' ? 'cro_issued')::text, '2 open, all covered false');
  perform kl_issue_cro(x1, '40HC', 2, i, current_date + 9, null, null, 'Named at a second depot');
  perform pg_temp.eq('2 of each size', kl_booking_glance(x1) -> 'auto' ->> 'cro_issued', kl_local_date(now())::text);

  -- 7. a booking of another company
  perform pg_temp.eq('own booking', (booking_issue_problem(x2, 'CRO') is not null)::text, 'true'); perform pg_temp.be(chi, rks); perform pg_temp.eq('of another company', booking_issue_problem(x2, 'CRO'), null); reset role;

  -- 9. the check before approval: ocean freight on a local invoice, and billed a second time (at Kinetic for the same customer only)
  foreach t in array array[rks, k] loop
    set local session_replication_role = replica;
    s := gen_random_uuid(); s2 := gen_random_uuid(); i := gen_random_uuid(); a := gen_random_uuid(); ag := gen_random_uuid(); ag2 := gen_random_uuid();
    insert into ff_shipments (id, tenant_id, ref, booking_type, mode, customer_name) values (s, t, 'TCHKF' || left(s::text, 6), 'Export', 'Sea FCL', 'Sample Exports');
    insert into invoices (id, tenant_id, series, type, doc_kind, status, ff_shipment_id, party_id, party_name, invoice_date, currency, grand_total, total_inr, made_in_erp, bill_type, erp_ref, invoice_no) values
      (i, t, 'T', 'AR', 'Proforma', 'Draft', s, ag, 'Sample Exports', current_date, 'INR', 100, 100, true, 'freight', 'TCHK/1', 'TCHK/1'), (a, t, 'T', 'AR', 'Proforma', 'Draft', s, ag, 'Sample Exports', current_date, 'INR', 100, 100, true, 'local', 'TCHK/2', 'TCHK/2'),
      (s2, t, 'T', 'AR', 'Proforma', 'Draft', s, ag2, 'Sample Imports', current_date, 'INR', 100, 100, true, 'local', 'TCHK/3', 'TCHK/3');
    insert into invoice_lines (tenant_id, invoice_id, line_no, particulars, qty, rate, currency, ex_rate, gst_rate) values (t, i, 1, 'OCEAN FREIGHT', 1, 100, 'INR', 1, 5), (t, a, 1, 'Ocean freight', 1, 100, 'INR', 1, 5), (t, s2, 1, 'BL FEES', 1, 100, 'INR', 1, 18);
    set local session_replication_role = origin; perform pg_temp.be(sid, t);
    perform pg_temp.has('local with freight', invoice_check(a) ->> 'faults', 'local invoice, but it bills ocean freight'); perform pg_temp.has('billed already', invoice_check(a) ->> 'faults', 'billed already on TCHK/1');
    perform pg_temp.eq('no freight, no word', (invoice_check(s2) ->> 'faults' ~ 'ocean freight|billed already')::text, 'false'); perform pg_temp.eq('its own type', (invoice_check(i) ->> 'faults' ~ 'local invoice, but')::text, 'false');
    reset role; set local session_replication_role = replica; update invoices set party_id = ag2 where id = a; set local session_replication_role = origin; perform pg_temp.be(sid, t);
    perform pg_temp.eq('another customer', (invoice_check(a) ->> 'faults' ~ 'billed already')::text, (t = rks)::text);
    reset role; set local session_replication_role = replica; update invoices set status = 'Cancelled', cancelled_at = now() where id = i; set local session_replication_role = origin; perform pg_temp.be(sid, t);
    perform pg_temp.eq('the other is cancelled', (invoice_check(a) ->> 'faults' ~ 'billed already')::text, 'false'); reset role;
  end loop;

  -- 10. sending a proforma: a remark about local charges or anything else that differs does not hold it (4020), a rate under the agreed one without its reason does (3755)
  foreach t in array array[rks, k] loop
    foreach r in array array['Local charges|THC: last time this customer paid less: 100 on LF/1, 01/12/2026.|done', 'Local charges|THC: less than the standard local charges: 90, agreed 100. Reason: agreed by phone (Sample)|done',
      'Local charges|THC: less than the standard local charges: 90, agreed 100. No reason is written.|Write why in the Local charges box', 'Ocean freight|Ocean freight of this booking is billed already on LF/1.|done', 'Zoho|Not in Zoho.|done'] loop
      execute format('create or replace function public.invoice_check(p_invoice uuid) returns jsonb language sql stable security definer set search_path to ''public'' as %L',
        format('select %L::jsonb', jsonb_build_object('faults', jsonb_build_array(jsonb_build_object('level', 'check', 'topic', split_part(r, '|', 1), 'text', split_part(r, '|', 2))), 'ok', '[]'::jsonb, 'skipped', '[]'::jsonb)));
      select v.id into a from invoices v where v.tenant_id = t and v.erp_ref = 'TCHK/3';
      delete from rks_invoice_approvals where invoice_id = a; perform pg_temp.be(sud, t);
      perform pg_temp.has('sent with: ' || r, pg_temp.said(format('select rks_invoice_approval_send(%L)', a)), split_part(r, '|', 3)); reset role;
    end loop;
    delete from rks_invoice_approvals where invoice_id = a; perform pg_temp.be(sud, t);
    perform pg_temp.eq('and with a reason', pg_temp.said(format('select rks_invoice_approval_send(%L, null, ''Agreed with the customer'')', a)), 'done'); reset role;
  end loop;

  -- 8. the switches of payments and papers are on, from their own file
  perform pg_temp.eq('13 switches', (select count(*)::text from kl_settings where tenant_id = k and value = 'true' and key in ('purchase_once', 'bank_nvocc', 'payment_checks', 'cash_limit', 'no_bank_line', 'money_history', 'issued_copy', 'payment_step', 'notes_like_rks', 'nv_bill_types', 'freight_certificate', 'file_rules', 'bl_check')), '13');
end $$;
rollback;
\echo Last check, one answer everywhere: passed
