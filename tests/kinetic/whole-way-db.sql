-- One NVOCC export and one NVOCC import from booking to close, as the people who do the work, with the BL approved by an Admin and signed by itself (3500 to 3751 together).
-- The money (invoices paid, agent's account settled) is planted; every other step goes the way of the screens. LOCAL copy; rolled back.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/kinetic/whole-way-db.sql
\set QUIET 1
begin;
create function pg_temp.eq(what text, got text, want text) returns void language plpgsql as $$ begin if got is distinct from want then raise exception '%: got %, wanted %', what, coalesce(got, 'nothing'), want; end if; end $$;
create function pg_temp.has(what text, got text, want text) returns void language plpgsql as $$ begin if coalesce(got, '') !~* want then raise exception '%: got %, wanted %', what, coalesce(got, 'nothing'), want; end if; end $$;
create function pg_temp.said(q text) returns text language plpgsql as $$ begin execute q; return 'done'; exception when others then return sqlerrm; end $$;
create function pg_temp.be(u uuid, t uuid default '346b813c-572d-487a-ba55-e800f04753fd') returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true); update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.paid(b uuid, what text) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); set local session_replication_role = replica;
  insert into public.invoices (id, tenant_id, booking_id, type, doc_kind, invoice_no, erp_ref, series, invoice_date, total_inr, grand_total, subtotal, currency, status, made_in_erp, bill_type, party_name, paid_at, paid_approved_by)
    values (gen_random_uuid(), '346b813c-572d-487a-ba55-e800f04753fd', b, 'AR', 'Tax Invoice', 'TWAY-' || what || left(b::text, 4), 'TWAY-' || what || left(b::text, 4), 'TEST', current_date, 100, 100, 100, 'INR', 'Paid', true, what, 'Sample', now(), 'Test');
  set local session_replication_role = origin; end $$;
create function pg_temp.settled(b uuid, a uuid) returns void language plpgsql as $$ declare s uuid := gen_random_uuid(); begin
  perform set_config('role', 'postgres', true); set local session_replication_role = replica;
  insert into public.booking_milestones (tenant_id, booking_id, key, completed_at) values ('346b813c-572d-487a-ba55-e800f04753fd', b, 'lc_agent_soa', now());
  set local session_replication_role = origin; end $$;
create function pg_temp.step(b uuid, no text, key text, on_day date) returns void language plpgsql as $$ begin perform public.kl_set_box_dates(b, key, jsonb_build_array(jsonb_build_object('no', no, 'd', on_day))); end $$;
create function pg_temp.at(b uuid) returns text language sql as $$ select g ->> 'stage' from public.kl_booking_glance(b) g $$;
do $$ declare
  k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; capt uuid := '2aee237f-6dc4-4a4a-8fc6-4d77839cd579'; chi uuid := '0137b53c-1264-43df-82ca-938a564fc977'; dha uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8';
  ex uuid := gen_random_uuid(); im uuid := gen_random_uuid(); ce uuid := gen_random_uuid(); ci uuid := gen_random_uuid(); d uuid := gen_random_uuid(); ag uuid; bl uuid; ap uuid; r text; n0 int; t date := (now() at time zone 'Asia/Kolkata')::date; g jsonb;
begin
  insert into empty_depots (id, tenant_id, name) values (d, k, 'TEST YARD WAY');
  select id into ag from agents where tenant_id = k and status = 'Active' order by id limit 1;
  update company_settings set mto_valid_till = t + 200, mto_insurance_till = t + 200 where tenant_id = k;
  insert into containers (id, tenant_id, container_no, size, container_type, fleet_status, current_port, port, current_depot_id, csc_expiry) values (ce, k, 'TESU0000034', '20', '20GP', 'available', 'NHAVA SHEVA', 'NHAVA SHEVA', d, t + 900), (ci, k, 'TESU0000055', '20', '20GP', 'on_vessel', 'JEBEL ALI', 'JEBEL ALI', null, t + 900);

  -- ---------- the export
  perform pg_temp.be(chi);
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, etd, eta, freight_terms, container_type, container_qty, workflow_status, booking_party_name, shipper, consignee, pod_agent_id, depot_id)
    values (ex, k, 'TWAY-E', 'nvocc', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', t - 20, (t - 14)::timestamptz, (t - 8)::timestamptz, 'Prepaid', '20GP', 1, 'Booked', 'Sample Exports', 'SAMPLE EXPORTS', 'SAMPLE TRADING', ag, d);
  perform kl_allocate_box(ex, 'TESU0000034'); perform pg_temp.eq('export starts', pg_temp.at(ex), 'Booked');
  perform kl_issue_cro(ex, '20GP', 1, d, t + 5);
  perform pg_temp.be(dha);
  perform pg_temp.step(ex, 'TESU0000034', 'gate_out', t - 18); perform pg_temp.step(ex, 'TESU0000034', 'gate_in', t - 16); perform pg_temp.eq('gated in', pg_temp.at(ex), 'Gated in');
  perform pg_temp.step(ex, 'TESU0000034', 'vessel_sailed', t - 14); perform pg_temp.eq('sailed', pg_temp.at(ex), 'Sailed');
  -- the House BL: made and sent by Chitra, approved by Capt. Khurana, not given out before the money is in
  perform set_config('role', 'postgres', true); insert into bls (tenant_id, booking_id, role, bl_type, status, bl_number) values (k, ex, 'House', 'Seaway', 'Draft', 'TWAYHBL01') returning id into bl;
  perform pg_temp.be(chi); perform kl_bl_save(bl, jsonb_build_object('shippedOnBoard', t - 14));
  perform pg_temp.has('no BL without the VGM', pg_temp.said(format('update bls set status = ''Issued'', issued_at = now() where id = %L', bl)), 'VGM is missing');
  insert into booking_vgm (booking_id, container_no, weight_kg, method, declared_by) values (ex, 'TESU0000034', 21800, 'Method 1 (weighed)', 'Test');
  perform pg_temp.has('the BL waits for the money', pg_temp.said(format('update bls set status = ''Issued'', issued_at = now() where id = %L', bl)), 'invoice|Admin');
  ap := kl_bl_send(bl, null, '{}');
  perform pg_temp.be(capt); n0 := kl_bl_approval_count(); perform pg_temp.eq('it waits for him', (select x ->> 'status' from jsonb_array_elements(kl_bl_approval_list()) x where x ->> 'id' = ap::text), 'Waiting');
  update approvals set status = 'Approved', decided_by = (select name from profiles where id = capt), decided_at = now() where id = ap;
  perform pg_temp.eq('one BL less for him', (n0 - kl_bl_approval_count())::text, '1');
  perform pg_temp.eq('our signature may go on', kl_bl_sign_check(bl, (kl_bl_sign_start(bl) ->> 'signoff')::uuid) ->> 'state', 'missing');
  perform pg_temp.be(chi); perform pg_temp.has('approved, and still unpaid', pg_temp.said(format('update bls set status = ''Issued'', issued_at = now() where id = %L', bl)), 'invoice');
  perform pg_temp.paid(ex, 'freight'); perform pg_temp.paid(ex, 'local');
  perform pg_temp.be(chi); perform pg_temp.eq('issued', pg_temp.said(format('update bls set status = ''Issued'', issued_at = now() where id = %L', bl)), 'done');
  perform kl_release_bl(bl); perform pg_temp.eq('released', (select status from bls where id = bl), 'Released');
  perform pg_temp.be(dha);
  perform pg_temp.step(ex, 'TESU0000034', 'discharge', t - 8); perform pg_temp.step(ex, 'TESU0000034', 'delivery', t - 6); perform pg_temp.step(ex, 'TESU0000034', 'empty_return', t - 4); perform pg_temp.eq('the empty is back', pg_temp.at(ex), 'Empty back');
  perform pg_temp.settled(ex, ag);
  perform pg_temp.be(sid); perform pg_temp.eq('nothing stops the closing', kl_booking_glance(ex) ->> 'stops', '[]'); perform kl_close_many(array[ex], null);
  g := kl_booking_glance(ex); perform pg_temp.eq('export closed, nothing to invoice', (g ->> 'closed') || coalesce(g ->> 'to_invoice', ''), 'true');

  -- ---------- the import: Collect, so freight and local are invoiced here; the DO waits for them and for the House BL
  perform pg_temp.be(chi);
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, etd, eta, freight_terms, container_type, container_qty, workflow_status, booking_party_name, shipper, consignee, origin_agent_id, return_depot_id)
    values (im, k, 'TWAY-I', 'nvocc', 'Import', 'JEBEL ALI', 'NHAVA SHEVA', t - 20, (t - 14)::timestamptz, (t - 8)::timestamptz, 'Collect', '20GP', 1, 'Booked', 'Sample Imports', 'SAMPLE TRADING', 'SAMPLE IMPORTS', ag, d);
  perform kl_attach_import_box(im, 'TESU0000055');
  perform kl_check_free_days(im, 14);
  perform pg_temp.be(dha);
  perform pg_temp.step(im, 'TESU0000055', 'vessel_sailed', t - 14); perform pg_temp.step(im, 'TESU0000055', 'discharge', t - 8); perform pg_temp.eq('arrived', pg_temp.at(im), 'Arrived');
  perform set_config('role', 'postgres', true); set local session_replication_role = replica; insert into bls (tenant_id, booking_id, role, bl_type, status, bl_number, issued_at) values (k, im, 'House', 'Seaway', 'Released', 'TWAYHBL02', now()); set local session_replication_role = origin;
  perform pg_temp.be(chi); perform pg_temp.has('the DO waits for the money', pg_temp.said(format('select kl_issue_do(%L, %L, %L)', im, 'Sample', t + 7)), 'invoice is not made');
  perform pg_temp.paid(im, 'freight'); perform pg_temp.paid(im, 'local');
  perform pg_temp.be(chi); perform pg_temp.has('and for the DO of the line', pg_temp.said(format('select kl_issue_do(%L, %L, %L)', im, 'Sample', t + 7)), 'line.s DO has not been received');
  perform kl_set_do_check(im, 'line_do_received', true); perform kl_issue_do(im, 'Sample', t + 7);
  perform pg_temp.be(dha); perform pg_temp.step(im, 'TESU0000055', 'delivery', t - 6); perform pg_temp.step(im, 'TESU0000055', 'empty_return', t - 5); perform pg_temp.eq('the empty is back', pg_temp.at(im), 'Empty back');
  perform pg_temp.settled(im, ag);
  perform pg_temp.be(sid); perform pg_temp.eq('nothing stops the closing of the import', kl_booking_glance(im) ->> 'stops', '[]'); perform kl_close_many(array[im], null); g := kl_booking_glance(im); perform pg_temp.eq('import closed, nothing to invoice', (g ->> 'closed') || coalesce(g ->> 'to_invoice', ''), 'true');
  if exists (select 1 from rks_unbilled() u where u.booking_id in (ex, im)) then raise exception 'Accounts still asks for one of them'; end if;
  perform pg_temp.be(sud); if kl_my_work()::text ~ 'TWAY-' then raise exception 'My work still asks for one of them'; end if;
  raise notice 'ok one export and one import, from booking to close';
end $$;
rollback;
