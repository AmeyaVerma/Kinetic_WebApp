-- 3738, and the facts of 3682 and 3700 that go with it: a paid proforma asks for its Tax Invoice, the sell rate is compared on NVOCC, the release type can be set, a UTR twice asks why.
-- LOCAL copy; rolled back.   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/kinetic/says-missing-db.sql
\set QUIET 1
begin;
create function pg_temp.eq(what text, got text, want text) returns void language plpgsql as $$ begin if got is distinct from want then raise exception '%: got %, wanted %', what, coalesce(got, 'nothing'), want; end if; end $$;
create function pg_temp.be(u uuid, t uuid default '346b813c-572d-487a-ba55-e800f04753fd') returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true); update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.pay(iv uuid, amt numeric, ref text) returns text language plpgsql as $$ declare h text; begin
  insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, reference, proof_path, proof_name) values ('346b813c-572d-487a-ba55-e800f04753fd', iv, current_date, amt, 'INR', 'Bank transfer', ref, 'test/advice.pdf', 'advice.pdf'); return 'saved';
  exception when others then get stacked diagnostics h = pg_exception_hint; return coalesce(nullif(h, ''), sqlerrm); end $$;
do $$ declare
  k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; chi uuid := '0137b53c-1264-43df-82ca-938a564fc977';
  b uuid := gen_random_uuid(); s uuid := gen_random_uuid(); a uuid := gen_random_uuid(); c uuid := gen_random_uuid(); fa uuid := gen_random_uuid(); j jsonb; r text; p uuid;
begin
  set local session_replication_role = replica;
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, etd, eta, arrival_date, freight_terms, container_type, container_qty, workflow_status, booking_party_name)
    values (b, k, 'TSAYS-1', 'nvocc', 'Import', 'JEBEL ALI', 'NHAVA SHEVA', current_date - 30, now() - interval '20 days', now() - interval '3 days', current_date - 3, 'Collect', '20GP', 1, 'Booked', 'Sample Imports');
  insert into ff_shipments (id, tenant_id, ref, booking_type, mode, customer_name, workflow_status, lc_v3) values (s, k, 'TSAYS-F', 'Import', 'Sea FCL', 'Sample Imports', 'Booked', true);
  insert into invoices (id, tenant_id, booking_id, ff_shipment_id, type, doc_kind, invoice_no, erp_ref, series, invoice_date, total_inr, grand_total, subtotal, currency, status, made_in_erp, bill_type, party_name)
    select x, k, bk, ff, 'AR', 'Proforma', no, no, 'TEST', current_date, 1000, 1000, 1000, 'INR', 'Approved', true, 'freight', 'Sample Imports'
      from (values (a, b, null::uuid, 'TSAYS-PF1'), (c, b, null, 'TSAYS-PF2'), (fa, null, s, 'TSAYS-PF3')) v(x, bk, ff, no);
  insert into invoice_lines (tenant_id, invoice_id, line_no, particulars, qty, rate, currency, amount, line_total) select k, x, 1, 'OCEAN FREIGHT', 1, 1000, 'INR', 1000, 1000 from unnest(array[a, c, fa]) x;
  set local session_replication_role = origin;

  -- 4 the UTR: once on each invoice without a word, a second time on the same one asks why
  perform pg_temp.eq('first part', pg_temp.pay(a, 400, 'SAMPLEUTR01'), 'saved'); perform pg_temp.eq('the same transfer on another invoice', pg_temp.pay(fa, 1000, 'SAMPLEUTR01'), 'saved');
  perform pg_temp.eq('the same on the same invoice', pg_temp.pay(a, 600, ' sampleutr01'), 'reason'); perform pg_temp.eq('another transfer', pg_temp.pay(a, 600, 'SAMPLEUTR02'), 'saved');

  -- 1 a paid proforma and an unpaid one stand apart; freight too; the paid one on Accounts' My work
  select array_to_string(blockers, ' | ') into r from _kl_close_state(b);
  if r !~ 'not fully paid: TSAYS-PF2( |$)' or r !~ 'Tax Invoice is still to be made, the proforma is paid: TSAYS-PF1( |$)' then raise exception 'NVOCC says: %', r; end if;
  if array_to_string(rks_close_blockers(s), ' | ') !~ 'Tax Invoice is still to be made' then raise exception 'freight says: %', rks_close_blockers(s); end if;
  perform pg_temp.be(sud); j := kl_my_work(); reset role;
  select string_agg(x ->> 'no', ',') into r from jsonb_array_elements(j -> 'to_tax') x where x ->> 'ref' = 'TSAYS-1'; perform pg_temp.eq('to make the Tax Invoice of', r, 'TSAYS-PF1');
  perform pg_temp.be(chi); j := kl_my_work(); reset role; perform pg_temp.eq('Accounts only', (j -> 'to_tax')::text, '[]');

  -- the two papers of an import, by the rule that refuses the Tax Invoice
  select x -> 'igm' || jsonb_build_array(x -> 'can') into j from jsonb_array_elements(j -> 'rows') x where x ->> 'ref' = 'TSAYS-1'; perform pg_temp.eq('IGM and arrival notice are asked for', j::text, '[false, false]');
  insert into booking_milestones (tenant_id, booking_id, key, completed_at) values (k, b, 'lc_igm_filed', now()), (k, b, 'lc_can_sent', now());
  perform pg_temp.be(chi); j := kl_booking_glance(b); reset role; perform pg_temp.eq('a tick is not a number', (j -> 'igm')::text || (j -> 'can')::text, 'falsetrue');
  set local session_replication_role = replica; update bookings set igm_no = '123456' where id = b; set local session_replication_role = origin;
  perform pg_temp.be(chi); perform pg_temp.eq('the number is in', (kl_booking_glance(b) -> 'igm')::text, 'true'); perform pg_temp.eq('staff are not told whether the rates are in', (kl_booking_glance(b) -> 'auto')::text, '{}'); reset role;

  -- 2 the sell rate on an NVOCC booking
  perform pg_temp.be(sud); j := invoice_check(c); reset role; if j::text !~ 'Sell rate: none entered' then raise exception 'no sell rate, and nobody says so: %', j; end if;
  insert into booking_charges (tenant_id, booking_id, charge_name, type, amount, currency) values (k, b, 'Ocean freight', 'sell', 1200, 'USD'), (k, b, 'Ocean freight', 'buy', 777, 'USD');
  perform pg_temp.be(sid); j := invoice_check(c); perform pg_temp.eq('an Admin sees the rate', (j::text ~ 'the sell rate on the booking is USD 1,200')::text, 'true'); perform pg_temp.eq('sell and buy are in', ((kl_booking_glance(b) -> 'auto') ? 'lc_rates_set')::text, 'true'); reset role;
  perform pg_temp.be(sud); j := invoice_check(c); reset role; if j::text !~ 'Sell rate' or j::text ~ '777' then raise exception 'Accounts: %', j; end if;
  set local session_replication_role = replica; update invoice_lines set rate = 1200, currency = 'USD' where invoice_id = c; set local session_replication_role = origin;
  perform pg_temp.be(sid); j := invoice_check(c); reset role; perform pg_temp.eq('the right rate is fine', (j::text ~ 'the sell rate on the booking is')::text, 'false');

  -- 3 the release type of a freight import
  perform pg_temp.be(chi); perform rks_bl_pending_set_type(s, 'Telex'); reset role; perform pg_temp.eq('release type', (select choice from ff_step_dates where ff_shipment_id = s and step_code = 'imp_obl_received'), 'Telex');

  -- 5 the Close step closes the freight booking; taking the tick away opens it
  perform pg_temp.be(sid);
  select id into p from lifecycle_steps where tenant_id = k and code = 'imp_close' and mode = 'Sea FCL' and active;
  reset role; set local session_replication_role = replica;
  insert into ff_containers (tenant_id, ff_shipment_id, container_no, empty_dropoff_on) values (k, s, 'TESU0000009', current_date); update invoices set doc_kind = 'Tax Invoice' where id = fa;
  -- 4054: closing also waits for the local invoice and the purchase invoice
  insert into invoices (tenant_id, series, type, doc_kind, status, ff_shipment_id, party_name, currency, fx_rate, subtotal, tax_total, grand_total, total_inr, invoice_date, made_in_erp, erp_ref, invoice_no, bill_type, locked_at) select tenant_id, series, type, 'Tax Invoice', status, ff_shipment_id, party_name, currency, fx_rate, 0, 0, 0, 0, invoice_date, made_in_erp, 'TSAY-L', 'TSAY-L', 'local', now() from invoices where id = fa;
  insert into sales_purchase_docs (tenant_id, ff_shipment_id, path, file_name, uploaded_by, uploaded_by_name, kind) values (k, s, 'test/say.pdf', 'say.pdf', sud, 'Sample', 'freight');
  set local session_replication_role = origin; perform pg_temp.be(sid);
  perform tick_ff_step(s, p, current_date, 'closed for the test'); reset role;
  perform pg_temp.eq('closed', (select (closed_at is not null and lc_closed)::text from ff_shipments where id = s), 'true');
  perform pg_temp.be(sid); perform pg_temp.eq('the page asks for nothing', (rks_booking_glance(s) ->> 'closed_on' is not null)::text, 'true'); perform untick_ff_step((select t.id from ff_lifecycle_ticks t where t.ff_shipment_id = s and t.step_id = p and t.unticked_at is null), 'test'); reset role;
  perform pg_temp.eq('open again', (select (closed_at is null and not lc_closed)::text from ff_shipments where id = s), 'true');
end $$;
rollback;
\echo Kinetic says what is missing: passed
