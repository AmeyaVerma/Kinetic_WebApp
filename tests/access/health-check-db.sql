-- 3760, 3761, 3762: what the health check of 26 Dec found. On a local copy; nothing is kept.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/access/health-check-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true);
  update public.profiles set active_tenant_id = t where id = u and active_tenant_id is distinct from t;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ declare r text; begin execute q into r; return null; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
create function pg_temp.ok(c boolean, what text) returns void language plpgsql as $$ begin if c is not true then raise exception 'health check: %', what; end if; end $$;
do $$ declare
  kin uuid := (select id from tenants where company_kind = 'kinetic'); rks uuid := (select id from tenants where company_kind = 'rks');
  sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; ame uuid := '03fa248f-d9df-4be8-b43b-8e43d22c40e2'; chi uuid := '0137b53c-1264-43df-82ca-938a564fc977';
  u uuid; pt uuid; ag uuid; mine uuid; other uuid; oparty uuid; a uuid; st uuid := gen_random_uuid(); iv uuid; ln uuid := gen_random_uuid(); r record; j jsonb; k text; n numeric; m numeric; x uuid; item uuid; got uuid[]; hc uuid := gen_random_uuid(); d date := date_trunc('month', current_date)::date;
begin
  select m2.user_id into strict u from memberships m2 join profiles p on p.id = m2.user_id where p.role = 'staff' and p.name ~* '\mtest\M' order by 1 limit 1;
  select b.id, try_uuid(b.booking_party_id) into strict mine, pt from bookings b where b.tenant_id = kin and b.module = 'nvocc' and exists (select 1 from parties p where p.id = try_uuid(b.booking_party_id) and p.tenant_id = kin) order by b.booking_ref limit 1;
  select b.id into strict other from bookings b where b.tenant_id = kin and b.module = 'nvocc' and try_uuid(b.booking_party_id) is distinct from pt order by b.booking_ref limit 1;
  select id into strict oparty from parties where tenant_id = kin and id <> pt order by id limit 1; select id into strict ag from agents where tenant_id = kin order by id limit 1;
  set local session_replication_role = replica;
  update profiles set status = 'Active', role = 'customer' where id = u; delete from memberships where user_id = u; insert into memberships (user_id, tenant_id, role) values (u, kin, 'customer');
  delete from portal_accounts where user_id = u; insert into portal_accounts (user_id, tenant_id, kind, party_id, portal_role) values (u, kin, 'customer', pt, 'Admin');
  update parties set gstin = null, gst_treatment = 'business_none', gst_none_confirmed_at = now() where id in (pt, oparty);
  insert into invoices (id, tenant_id, booking_id, party_id, type, doc_kind, invoice_no, erp_ref, series, invoice_date, total_inr, grand_total, currency, status, locked_at, published_to_portal, made_in_erp) select v.i, kin, v.b, v.p, 'AR', 'Tax Invoice', v.no, v.no, 'TEST', current_date, 100, 100, 'INR', 'Sent', now(), true, true
    from (values (hc, mine, pt, 'HC-O1'), (gen_random_uuid(), other, oparty, 'HC-O2')) v(i, b, p, no);
  insert into issued_invoice_copies (invoice_id, tenant_id, path, snap, saved_by, saved_by_name) select id, kin, 'k/test.pdf', '{}', sid, 'Test' from invoices where invoice_no in ('HC-O1', 'HC-O2');
  set local session_replication_role = origin;

  -- 3760: a customer asks about somebody else's booking or party
  perform pg_temp.be(sid, kin); perform pg_temp.ok(kl_booking_status(other) is not null, 'staff no longer read the status of a booking');
  perform pg_temp.be(u, kin);
  perform pg_temp.ok(kl_booking_status(other) is null, 'a customer reads the status of another booking');
  perform pg_temp.ok(kl_booking_status(mine) is not null, 'a customer no longer reads the status of his own booking');
  perform pg_temp.ok(release_blocked_reason(other, null) = 'Booking not found.', 'a customer learns what another booking waits for');
  perform pg_temp.ok(pg_temp.err(format('select nvocc_request_resume(%L, ''x'')', other)) like '%does not exist%', 'a customer asks to resume another booking');
  perform pg_temp.ok((select count(*) from unpaid_release_invoices(other, null)) = 0, 'a customer reads unpaid invoices of another booking');
  -- his papers: the letterhead of his own company without the bank, and only his own invoices
  j := portal_paper_company(); perform pg_temp.ok(j ->> 'code' = 'kinetic' and coalesce(j ->> 'legal_name', '') <> '' and not (j::text ~* 'bank|ifsc'), 'the letterhead for a portal login: ' || coalesce(j::text, 'nothing'));
  got := array(select portal_invoices_with_file());
  perform set_config('role', 'postgres', true);
  perform pg_temp.ok(hc = any (got) and not exists (select 1 from unnest(got) g join invoices i on i.id = g where i.party_id is distinct from pt), 'the Open button: his own invoice with a kept copy, and nobody else''s');
  perform pg_temp.be(sid, kin); perform pg_temp.ok(portal_paper_company() is null, 'staff get the portal''s letterhead');
  perform set_config('role', 'anon', true); perform set_config('request.jwt.claims', '{}', true);
  foreach k in array array['portal_receipts()', 'portal_invoices_with_file()', 'portal_paper_company()', '_kl_receipt_hidden(gen_random_uuid())'] loop perform pg_temp.ok(pg_temp.err('select ' || k || '::text') like '42501%', 'without a login: ' || k); end loop;
  perform set_config('role', 'postgres', true);

  -- a reopen of the agent's statement: a second Admin decides it, staff do not
  insert into approvals (tenant_id, entity_type, entity_id, summary, requested_by, requested_by_user, payload) values (kin, 'soa_reopen', st::text, 'test', 'Siddharth', sid, '{}') returning id into a;
  perform pg_temp.be(chi, kin); perform pg_temp.ok(pg_temp.err(format('select decide_soa_reopen(%L, false, ''no'')', a)) is not null, 'staff decide a reopen');
  perform pg_temp.be(ame, kin); k := pg_temp.err(format('select decide_soa_reopen(%L, false, ''no'')', a)); perform pg_temp.ok(k is null, 'a second Admin cannot decide a reopen: ' || k);
  perform set_config('role', 'postgres', true); perform pg_temp.ok((select status from approvals where id = a) = 'Rejected', 'the reopen is still open');

  -- 3761: a hazardous booking asked for in the portal
  j := jsonb_build_object('pol', 'NHAVA SHEVA', 'pod', 'JEBEL ALI', 'containerQty', '2', 'containerType', '20GP', 'commodity', 'PAINT', 'direction', 'Export', 'hazardous', true, 'hsCode', '320890', 'readyDate', (current_date + 5)::text, 'weightPerBoxKg', '20000');
  perform pg_temp.be(u, kin); x := kl_portal_request_booking(j); perform set_config('role', 'postgres', true);
  perform pg_temp.ok((select summary like 'HAZARDOUS CARGO.%' and payload ->> 'hazardous_cargo' = 'Yes' and payload ->> 'hs_code_given' = '320890' from approvals where entity_id = x::text), 'the approver is not told that the cargo is hazardous');
  perform pg_temp.be(sid, kin); select id into a from approvals where entity_id = x::text;
  k := pg_temp.err(format('select kl_decide_portal_request(%L, true, null)', a)); perform pg_temp.ok(k is null, 'the request cannot be approved: ' || k); perform set_config('role', 'postgres', true);
  perform pg_temp.ok((select b.hazmat_status = 'Haz' and b.hs_code = '320890' from bookings b join booking_requests q on q.booking_id = b.id where q.id = x), 'the booking is not hazardous');
  -- the agent's request: the shipper he typed is looked up
  update portal_accounts set kind = 'agent', party_id = null, agent_id = ag where user_id = u; update profiles set role = 'agent' where id = u;
  perform pg_temp.be(u, kin); x := kl_portal_request_booking((j - 'weightPerBoxKg') || jsonb_build_object('customerName', 'Nobody At All 77')); perform pg_temp.be(sid, kin); select id into a from approvals where entity_id = x::text;
  perform pg_temp.ok(pg_temp.err(format('select kl_decide_portal_request(%L, true, null)', a)) like '%Nobody At All 77%', 'an unknown shipper is not named');
  perform set_config('role', 'postgres', true); update parties set legal_name = 'HEALTH CHECK SHIPPER PVT LTD', display_name = legal_name where id = pt;
  update parties set display_name = 'HEALTH CHECK SHIPPER PVT LTD' where id = pt; update booking_requests set payload = payload || '{"customerName": "Health Check Shipper Pvt. Ltd."}' where id = x;
  perform pg_temp.be(sid, kin); k := pg_temp.err(format('select kl_decide_portal_request(%L, true, null)', a)); perform pg_temp.ok(k is null, 'an agent''s request cannot be approved: ' || k);

  -- the boxes of the agent's account: as booked while not all are allocated
  perform set_config('role', 'postgres', true); set local session_replication_role = replica;
  update bookings set container_qty = 3, container_type = '20GP', container_details = '[{"containerType":"20GP"},{"containerType":"40HC"}]' where id = mine; delete from booking_containers where booking_id = mine;
  select * into r from _kl_soa_boxes(mine); perform pg_temp.ok(r.n20 = 2 and r.n40 = 1, format('3 boxes booked, one of them 40: counted %s and %s', r.n20, r.n40));
  -- what the agent sent about a statement ends with it
  delete from kl_settlements where agent_id = ag and month = d;
  insert into kl_settlements (id, tenant_id, agent_id, ref, month, currency, status, sent_at) values (st, kin, ag, 'TEST-HC-1', d, 'USD', 'sent', now());
  insert into kl_settlement_lines (id, tenant_id, settlement_id, side, kind, what, agent_collected, kinetic_due, agent_due, agent_says) values (ln, kin, st, 'Import', 'freight_collect', 'test', 1, 9, 2, 'disputed');
  set local session_replication_role = origin;
  insert into approvals (tenant_id, entity_type, entity_id, summary, requested_by) values (kin, 'portal_soa_confirm', st::text, 'test', 'Agent'), (kin, 'portal_soa_dispute', ln::text, 'test', 'Agent');
  update kl_settlements set status = 'finalised' where id = st;
  perform pg_temp.ok(not exists (select 1 from approvals where entity_id in (st::text, ln::text) and status = 'Pending'), 'the agent''s requests still wait after the statement is finalised');

  -- 3762: dollars are never rupees
  select id into item from invoice_items where tenant_id = kin and name ilike 'ocean freight%' order by name limit 1;
  j := jsonb_build_object('doc_type', 'sales', 'booking_id', mine, 'party_id', pt, 'currency', 'USD', 'exchange_rate', 1, 'bill_type', 'additional_local',
    'lines', jsonb_build_array(jsonb_build_object('item_id', item, 'particulars', 'OCEAN FREIGHT', 'qty', 1, 'rate', 1000, 'currency', 'USD', 'ex_rate', 1, 'gst_rate', 0)));
  update parties set state = 'Maharashtra', country = 'India', gst_treatment = 'business_none' where id = pt;
  perform pg_temp.be(sid, kin); perform pg_temp.ok(pg_temp.err(format('select save_invoice(%L)', j)) like '%exchange rate%', 'a dollar invoice is saved with the rate 1');
  iv := save_invoice(jsonb_set(jsonb_set(j, '{exchange_rate}', '95.5'), '{lines,0,ex_rate}', '95.5')); select total_inr, grand_total into n, m from invoices where id = iv;
  perform pg_temp.ok(n = 95500 and m = 1000, format('USD 1,000 at 95.50 is saved as %s, in rupees %s', m, n));
  -- the sales register: a credit note is taken off once
  perform set_config('role', 'postgres', true); set local session_replication_role = replica;
  insert into invoices (id, tenant_id, booking_id, party_id, type, doc_kind, invoice_no, erp_ref, series, invoice_date, subtotal, tax_total, total_inr, grand_total, currency, status, locked_at, made_in_erp) values (ln, kin, mine, pt, 'AR', 'Tax Invoice', 'HC-T1', 'HC-T1', 'TEST', current_date, 1000, 180, 1180, 1180, 'INR', 'Sent', now(), true);
  insert into invoices (tenant_id, booking_id, party_id, type, doc_kind, invoice_no, erp_ref, series, invoice_date, subtotal, tax_total, total_inr, grand_total, currency, status, locked_at, made_in_erp, against_invoice_id) values (kin, mine, pt, 'AR', 'Credit Note', 'HC-C1', 'HC-C1', 'TEST', current_date, 100, 18, 118, 118, 'INR', 'Sent', now(), true, ln);
  insert into invoice_receipts (tenant_id, invoice_id, received_on, currency, amount, mode) values (kin, ln, current_date, 'INR', 62, 'Bank transfer');
  set local session_replication_role = origin;
  perform pg_temp.be(sid, kin); select sum(total_inr), max(balance) filter (where number = 'HC-T1') into n, m from fin_staff_ar('period', current_date, current_date) where number in ('HC-T1', 'HC-C1');
  perform pg_temp.ok(n = 1062 and m = 1000, format('1,180 less a credit note of 118 is %s in the Sales register, left to pay %s', n, m));
  -- receipts: only for who sees the amounts
  perform pg_temp.ok((select count(*) from invoice_receipts where invoice_id = ln) = 1, 'an Admin does not see the receipt');
  perform pg_temp.be(chi, kin); perform pg_temp.ok(public.kl_sees_amounts() or (select count(*) from invoice_receipts where invoice_id = ln) = 0, 'staff without the amounts read the receipts of an NVOCC invoice');
  perform set_config('role', 'postgres', true);
end $$;
rollback;
\echo ok health check (3760, 3761, 3762)
