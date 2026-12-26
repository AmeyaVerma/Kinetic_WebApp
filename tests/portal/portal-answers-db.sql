-- What every function answers to a customer, an agent and staff of RKS and Kinetic, on made-up records in a LOCAL copy; each call and all records are taken back.
-- psql -d <copy> -v only=<k|r|ka|...> -f this file: only the people whose name begins so (k Kinetic, r RKS).
-- One line per call: who|function|argument|answer. Words that a portal login must never read are planted as SECRET...; tests/kinetic/kl-portal-db.sh looks for them and compares the lines of two databases.
\set QUIET 1
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set jit = off;
begin;
create function pg_temp.u(k text) returns uuid language sql immutable as $$ select md5('portal answers ' || k)::uuid $$;
create temp table ten as select case company_kind when 'rks' then 'r' else 'k' end c, id, company_kind = 'rks' rks from tenants where company_kind in ('rks', 'kinetic');
create temp table who as select c || w w, pg_temp.u(c || w) id, t.id tenant_id, r role, kind, prole from ten t cross join (values ('admin', 'admin', null, null), ('docs', 'documentation', null, null), ('acc', 'accounts', null, null),
  ('cadm', 'customer', 'customer', 'Admin'), ('cview', 'customer', 'customer', 'Viewer'), ('cacc', 'customer', 'customer', 'Accounts'), ('other', 'customer', 'customer', 'Admin'), ('agent', 'agent', 'agent', 'Admin')) x(w, r, kind, prole);
grant select on ten, who to public;

set local session_replication_role = replica;
insert into auth.users (id, email) select id, w || '@example.test' from who;
insert into profiles (id, name, email, role, status, tenant_id, active_tenant_id) select id, 'Person ' || w, w || '@example.test', role, 'Active', tenant_id, case when kind is null then tenant_id end from who;
insert into memberships (user_id, tenant_id, role) select id, tenant_id, role from who where kind is null;
insert into data_use_acceptances (tenant_id, user_id, version) select tenant_id, id, 'v1' from who where kind is null;
insert into rks_invoice_approval_rules (tenant_id, first_user, second_user, third_user) select id, pg_temp.u(c || 'admin'), pg_temp.u(c || 'docs'), pg_temp.u(c || 'acc') from ten on conflict (tenant_id) do update set on_proforma = true;
insert into access_grants (tenant_id, user_id, key) select w.tenant_id, w.id, a.key from who w join access_catalogue a on a.key ~ case when w.role = 'documentation' then 'documents|portal|nvocc_list|shipment|do_desk|bl_' else 'acc\.|invoic' end where w.kind is null and w.role <> 'admin' on conflict do nothing;
insert into parties (id, tenant_id, code, legal_name, display_name, status, sales_person, credit_limit_amount) select pg_temp.u(c || p), id, 'ZA' || c || p, 'Portal Test ' || c || p, 'Portal Test ' || c || p, 'Active', 'SECRETSALES', 919191 from ten cross join (values ('A'), ('B')) x(p);
insert into agents (id, tenant_id, name, status) select pg_temp.u(c || 'AG'), id, 'SECRETAGENT ' || c, 'Active' from ten;
insert into portal_accounts (id, user_id, tenant_id, kind, party_id, agent_id, portal_role) select pg_temp.u('pa' || w), id, tenant_id, kind, case when kind = 'customer' then pg_temp.u(left(w, 1) || case when w like '%other' then 'B' else 'A' end) end, case when kind = 'agent' then pg_temp.u(left(w, 1) || 'AG') end, prole from who where kind is not null;

-- freight, both companies: an open import with an overdue container, one on hold, one of the other customer
insert into ff_shipments (id, tenant_id, ref, booking_type, mode, booking_party_id, customer_id, customer_name, hbl_freight_terms, shipper, consignee, commodity, workflow_status, mbl_no, agent_name, line_name, port_of_loading, destination, on_hold, hold_reason, sell_amount, remark, hold_note, line_booking_no, free_days, pol_etd, pod_eta, created_at, hbl_no)
select pg_temp.u(c || k), id, 'ZA' || upper(c) || '-' || k, 'Import', 'Sea FCL', pg_temp.u(c || p), pg_temp.u(c || p)::text, 'Portal Test', 'Collect', 'Shipper', 'Consignee', 'YARN', 'Booked', 'SECRETMBL' || k, 'SECRETAGENT ' || c, 'Test Line', 'SOHAR', 'NHAVA SHEVA', h, case when h then 'Payment pending: SECRETHOLD' end, 313131, 'SECRETREMARK', 'SECRETNOTE', 'LINE' || k, 5,
       current_date - 40, current_date - 30, now() - interval '45 days', 'HBL' || c || k from ten cross join (values ('f1', 'A', false), ('f2', 'A', true), ('f3', 'B', false)) x(k, p, h);
insert into ff_containers (id, tenant_id, ff_shipment_id, container_no, size_type, seal_no, discharged_on) select pg_temp.u(c || 'box' || k), id, pg_temp.u(c || k), 'TESU20000' || case k when 'f1' then '01' else '03' end, '20GP', 'SEAL9', current_date - 25 from ten cross join (values ('f1'), ('f3')) x(k);
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path, visible_to_portal, uploaded_at) select pg_temp.u(c || d), id, pg_temp.u(c || f), s, v, 'upload', 'Uploaded', case when vis then s || '_v' || v || '.pdf' else 'SECRETFILE_' || s || '.pdf' end, id || '/' || pg_temp.u(c || f) || '/' || d || '.pdf', vis, now() - interval '20 days'
  from ten cross join (values ('d1', 'f1', 'HBL', 1, true), ('d2', 'f1', 'MBL', 1, false), ('d3', 'f1', 'HBL_DRAFT', 1, true), ('d4', 'f1', 'DO', 1, false), ('d5', 'f3', 'HBL', 1, true), ('d6', 'f1', 'CAN', 1, true)) x(d, f, s, v, vis);
insert into ff_hbl_draft_reviews (id, tenant_id, ff_shipment_id, doc_file_id, version, sent_by_name, status, sent_at) select pg_temp.u(c || 'rev'), id, pg_temp.u(c || 'f1'), pg_temp.u(c || 'd3'), 1, 'Staff', 'Waiting', now() - interval '20 days' from ten;
insert into ff_vendor_lines (tenant_id, ff_shipment_id, role, vendor_name, buy_amount) select id, pg_temp.u(c || 'f1'), 'Carrier', 'SECRETVENDOR', 626262 from ten;
insert into release_overrides (tenant_id, ff_shipment_id, reason, approved_by) select id, pg_temp.u(c || 'f1'), 'SECRETPASS', 'x' from ten;
insert into record_comments (tenant_id, table_name, record_id, author_name, body) select id, 'ff_shipments', pg_temp.u(c || 'f1'), 'x', 'SECRETCOMMENT' from ten;
-- invoices: one sent, a proforma nobody approved, a proforma sent and then changed, a credit note not sent, one of the other customer
insert into invoices (id, tenant_id, ff_shipment_id, series, type, doc_kind, status, party_id, party_name, currency, invoice_date, due_date, invoice_no, made_in_erp, total_inr, grand_total, published_to_portal, locked_at, created_at, remarks)
select pg_temp.u(c || k), id, pg_temp.u(c || f), 'ZA', 'AR', dk, st, pg_temp.u(c || p), 'Portal Test', 'INR', current_date - 20, current_date - 5, no, true, amt, amt, pub, case when lk then now() end, now() - interval '20 days', case when k = 'i1' then null else 'SECRETREASON' end
  from ten cross join (values ('i1', 'f1', 'Tax Invoice', 'Sent', 'A', 'ZAINV1', 700, true, true), ('i2', 'f1', 'Proforma', 'Draft', 'A', 'SECRETPF', 424242, false, false), ('i3', 'f1', 'Proforma', 'Sent', 'A', 'SECRETCHG', 636363, true, false), ('i4', 'f1', 'Credit Note', 'Draft', 'A', 'SECRETCN', 535353, false, false), ('i5', 'f3', 'Tax Invoice', 'Sent', 'B', 'ZAOTHER', 818181, true, true)) x(k, f, dk, st, p, no, amt, pub, lk);
insert into approvals (id, tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status) select pg_temp.u(c || 'ap'), id, 'mark_as_paid', pg_temp.u(c || 'i2')::text, 'x', 'SECRETASK', 'x', 'Pending' from ten;

-- NVOCC, Kinetic only
insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, freight_terms, workflow_status, booking_party_id, booking_party_name, container_type, container_qty, booking_date, mbl_no, pod_agent_id, shipping_line, vessel_name, voyage_no, etd, eta, shipper, consignee, cargo_description, created_at, hold_reason)
select pg_temp.u('k' || k), id, 'ZN-' || upper(k), 'nvocc', d, case d when 'Import' then 'SOHAR' else 'MUNDRA' end, case d when 'Import' then 'NHAVA SHEVA' else 'JEBEL ALI' end, 'Collect', case when k = 'n2' then 'Hold' else 'Booked' end, pg_temp.u('k' || p)::text, 'Portal Test', '20GP', 1, current_date - 40, 'SECRETMBL' || k, pg_temp.u('kAG'), 'Test Line', 'TEST SHIP', '001E',
       now() - interval '39 days', now() - interval '30 days', 'Shipper', 'Consignee', 'YARN', now() - interval '40 days', case when k = 'n2' then 'Payment pending: SECRETHOLD' end from ten cross join (values ('n1', 'Import', 'A'), ('n2', 'Export', 'A'), ('n3', 'Import', 'B')) x(k, d, p) where not rks;
insert into containers (id, tenant_id, container_no, size, container_type) select pg_temp.u('kc1'), id, 'TESU3000001', '20', '20GP' from ten where not rks;
insert into booking_containers (tenant_id, booking_id, container_id, size_group) select id, pg_temp.u('kn1'), pg_temp.u('kc1'), '20GP' from ten where not rks;
insert into container_events (tenant_id, container_id, event, event_at, booking_id, source) select id, pg_temp.u('kc1'), 'discharge', now() - interval '25 days', pg_temp.u('kn1'), 'staff' from ten where not rks;
insert into dnd_billing (tenant_id, booking_id, container_id, billed_from, billed_to, chargeable_days, amount, currency, status) select id, pg_temp.u('kn1'), pg_temp.u('kc1'), current_date - 10, current_date - 5, 5, 747474, 'USD', 'draft' from ten where not rks;
insert into bls (id, tenant_id, booking_id, role, bl_type, status, lifecycle, bl_number, mbl_number, carrier_booking_no) select pg_temp.u('kl' || k), id, pg_temp.u('k' || b), r, 'Original', s, 'Draft', n, 'SECRETMBLX', 'SECRETCARRIER' from ten cross join (values ('1', 'n1', 'House', 'Draft', 'KLZA0000001'), ('2', 'n1', 'Master', 'Draft', 'SECRETMASTER'), ('3', 'n3', 'House', 'Issued', 'KLZA0000003')) x(k, b, r, s, n) where not rks;
insert into booking_documents (id, tenant_id, booking_id, doc_type, status, storage_path, uploaded_at) select pg_temp.u('kbd' || k), id, pg_temp.u('kn1'), t, 'uploaded', pg_temp.u('kn1') || '/SECRETPATH' || k || '.pdf', now() from ten cross join (values ('1', 'MBL'), ('2', 'Vendor Invoice'), ('3', 'HBL')) x(k, t) where not rks;
insert into invoices (id, tenant_id, booking_id, series, type, doc_kind, status, party_id, party_name, currency, invoice_date, invoice_no, made_in_erp, total_inr, grand_total, published_to_portal, created_at) select pg_temp.u('kni'), id, pg_temp.u('kn1'), 'ZA', 'AR', 'Proforma', 'Draft', pg_temp.u('kA'), 'Portal Test', 'INR', current_date - 20, 'SECRETNPF', true, 434343, 434343, false, now() - interval '20 days' from ten where not rks;
insert into release_overrides (tenant_id, booking_id, reason, approved_by, what) select id, pg_temp.u('kn1'), 'SECRETPASS', 'x', 'BL' from ten where not rks;
set local session_replication_role = origin;

create temp table out_ (who text, f text, arg text, r text); grant all on out_ to public;
create function pg_temp.be(p_u uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true), set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true), set_config('request.headers', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_u, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true); end $$;
-- the call is made and taken back at once; the time of day and made-up ids differ in every run
create function pg_temp.one(q text) returns text language plpgsql as $$ declare h text; begin
  begin execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'')::text from (%s) x', q) into h; raise exception '%', h using errcode = 'ZZ998';
  exception when sqlstate 'ZZ998' then h := sqlerrm; when others then h := 'REFUSED ' || sqlerrm; end;
  return translate(regexp_replace(regexp_replace(h, '\d\d:\d\d:\d\d[.\d+:]*', 'T', 'g'), '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}', 'U', 'g'), E'\n|', '  '); end $$;
create temp table ids as
  select c, k, t, pg_temp.u(c || k)::text v from ten cross join (values ('f1', 'ff'), ('f2', 'ff'), ('f3', 'ff'), ('i1', 'inv'), ('i2', 'inv'), ('i5', 'inv'), ('d2', 'doc'), ('d3', 'doc'), ('d5', 'doc'), ('rev', 'doc'), ('A', 'party'), ('B', 'party'), ('AG', 'agent'), ('boxf1', 'box'), ('ap', 'ap')) x(k, t)
  union all select c, k, t, pg_temp.u(c || k)::text from ten cross join (values ('n1', 'bk'), ('n2', 'bk'), ('n3', 'bk'), ('ni', 'inv'), ('l1', 'bl'), ('l2', 'bl'), ('l3', 'bl'), ('c1', 'box'), ('bd1', 'doc'), ('bd3', 'doc')) x(k, t) where c = 'k'
  union all select c, 'ten', 'ten', id::text from ten;
create temp table fn as select p.oid, p.oid::regprocedure::text sig, p.proname, p.pronargs - p.pronargdefaults need, array(select t::regtype::text from unnest(p.proargtypes) with ordinality z(t, o) order by o) ty, p.proargnames an from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype) and p.proname !~ '(^pg_|^http|zoho_sync|session)';
create temp table now_ as select * from who where w ~ ('^' || :'only');
grant select on ids, fn, now_ to public;
create temp table refs as select * from (values ('r', 'ZAR-f1'), ('r', 'ZAR-f3'), ('k', 'ZAK-f1'), ('k', 'ZN-N1'), ('k', 'ZN-N3')) x(c, v); grant select on refs to public;
-- the other arguments of a call, by type and name
create function pg_temp.arg(p_c text, p_ty text, p_an text, p_first text) returns text language sql as $$ select case
  when p_ty = 'uuid' then case when p_an ~ 'ff|ship' and p_first = 'bk' or p_an ~ 'booking' and p_first = 'ff' then 'null' else quote_literal(pg_temp.u(p_c || case when p_an ~ 'ff|ship' then 'f1' when p_an ~ 'part|cust' then 'A' when p_an ~ 'agent' then 'AG' when p_an ~ 'box|container' then case p_c when 'k' then 'c1' else 'boxf1' end when p_an ~ 'inv' then 'i1' when p_an ~ 'booking' then 'n1' else 'f1' end)) || '::uuid' end
  when p_ty = 'text' then quote_literal(case when p_an ~ 'ref' then case p_c when 'k' then 'ZN-N1' else 'ZAR-f1' end when p_an ~ 'table' then 'ff_shipments' when p_an ~ 'door|what' then 'DO' when p_an ~ 'dir|type' then 'Import' else 'ZA' end)
  when p_ty = 'date' then case when p_an ~ 'to|end|till' then 'current_date' else 'current_date - 60' end when p_ty = 'boolean' then 'true' when p_ty in ('integer', 'bigint', 'numeric') then '1' when p_ty = 'jsonb' then '''{}''::jsonb' when p_ty = 'uuid[]' then 'array[' || quote_literal(pg_temp.u(p_c || 'f1')) || '::uuid]'
  when p_ty like '%[]' then '''{}''::' || p_ty else 'null::' || p_ty end $$;
do $$ declare w record; f record; a record; rest text; begin
  for w in select x.*, left(x.w, 1) c from now_ x order by x.w loop
    perform pg_temp.be(w.id);
    for f in select * from fn order by sig loop
      if not has_function_privilege(f.oid, 'execute') then insert into out_ values (w.w, f.sig, '', 'NO RIGHT'); continue; end if;
      if f.need = 0 then insert into out_ values (w.w, f.sig, '', pg_temp.one(format('select * from public.%I()', f.proname))); continue; end if;
      if f.need > 4 then continue; end if;
      for a in select k, t, quote_literal(v) || '::uuid' v from ids where f.ty[1] = 'uuid' and c = w.c and (w.kind is not null and f.need < 3 or case when f.an[1] ~ 'ff|ship' then t = 'ff' when f.an[1] ~ 'booking' then t in ('bk', 'ff') when f.an[1] ~ 'inv' then t = 'inv' when f.an[1] ~ 'part|cust' then t = 'party' when f.an[1] ~ 'agent' then t = 'agent' when f.an[1] ~ 'ten' then t = 'ten' when f.an[1] ~ 'bl' then t = 'bl' else k in ('f1', 'n1', 'i1', 'd3', 'l1', 'ap') end)
               union all select v, 'ref', quote_literal(v) from refs where f.ty[1] = 'text' and c = w.c and f.an[1] ~ 'ref|query|search|text|^q$|term|^p$'
               union all select '', '', pg_temp.arg(w.c, f.ty[1], f.an[1], '') where f.ty[1] <> 'uuid' and not (f.ty[1] = 'text' and f.an[1] ~ 'ref|query|search|text|^q$|term|^p$') loop
        select string_agg(', ' || pg_temp.arg(w.c, f.ty[n], f.an[n], a.t), '' order by n) into rest from generate_series(2, f.need) n;
        insert into out_ values (w.w, f.sig, a.k, pg_temp.one(format('select * from public.%I(%s%s)', f.proname, a.v, coalesce(rest, ''))));
      end loop;
    end loop;
    if w.kind is not null then
      for f in select c.relname from pg_class c where relkind in ('r', 'v') and relnamespace = 'public'::regnamespace and has_table_privilege(c.oid, 'select') order by 1 loop insert into out_ values (w.w, 'rows of ' || f.relname, '', pg_temp.one(format('select * from public.%I', f.relname))); end loop;
    end if;
  end loop; perform set_config('role', 'postgres', true); end $$;
select who || '|' || f || '|' || arg || '|' || r from out_ order by who, f, arg;
\echo portal-answers ok
rollback;
