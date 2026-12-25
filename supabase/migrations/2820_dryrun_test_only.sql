-- 2820 dry run, TEST rows only (DEV 37, 22 Dec). One transaction; the last statement raises the result, so everything (2820 itself, when pasted
-- in) is rolled back. It never touches a real row: it makes its own TEST parties, bookings, BL rows, invoices, lines, documents, milestones and
-- three TEST portal logins (an RKS customer, a Kinetic customer and a Kinetic agent) with session_replication_role = replica, so no trigger,
-- mail or audit row fires. Staff are real logins only read through, picked by the x-sd-company header, nothing about them is changed.
--
-- What it proves:
--   A. Before 2820 the hole is real: a TEST portal login reads MBL, shipping line, hold reason and invoice notes directly.
--   B. After 2820 every fenced table returns 0 rows to each TEST portal login, in its own company and with the other company's header.
--   C. The portal functions still return the login's own TEST rows, and nothing in them carries a TEST secret value.
--   D. Staff (an RKS Admin and an RKS Accounts login, plus the Admin on the Kinetic address) see exactly the same rows on every fenced table,
--      compared by row count and an md5 of every visible row, before and after.
--   E. Every function a portal screen calls returns no column named like a section-3 field.
begin;
create temp table pr (n serial, check_name text, ok boolean, detail text) on commit drop;
create temp table ids (k text primary key, v uuid) on commit drop;
create temp table snap (who text, phase text, tbl text, n bigint, h text, primary key (who, phase, tbl)) on commit drop;
grant all on pr, ids, snap to authenticated;
grant usage on sequence pr_n_seq to authenticated;

-- Row count and md5 of every row a login can see, per fenced table.
create function pg_temp.snap(p_who text, p_phase text) returns void language plpgsql as $f$
declare t text; v_n bigint; v_h text;
begin
  foreach t in array array['bookings', 'bl_state', 'bls', 'invoices', 'invoice_lines', 'booking_containers', 'kl_delivery_orders',
                           'parties', 'booking_documents', 'booking_milestones'] loop
    execute format('select count(*), md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from public.%I x', t) into v_n, v_h;
    insert into snap values (p_who, p_phase, t, v_n, v_h);
  end loop;
end $f$;

-- TEST data --------------------------------------------------------------------------------------------------------------------------------
set local session_replication_role = replica;
do $$
declare r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; k uuid := '346b813c-572d-487a-ba55-e800f04753fd';
        pr_ uuid := gen_random_uuid(); pk uuid := gen_random_uuid(); ag uuid := gen_random_uuid();
        br uuid := gen_random_uuid(); bk uuid := gen_random_uuid();
        ir uuid := gen_random_uuid(); ik uuid := gen_random_uuid();
        ur uuid := gen_random_uuid(); uk uuid := gen_random_uuid(); ua uuid := gen_random_uuid();
begin
  insert into public.parties (id, tenant_id, code, legal_name, display_name, is_test, remarks, sanctions_note) values
    (pr_, r, 'TESTH3R', 'TEST H3 Fence Party RKS', 'TEST H3 Fence Party RKS', true, 'TEST-SECRET-REMARK', 'TEST-SECRET-SANCTION'),
    (pk, k, 'TESTH3K', 'TEST H3 Fence Party Kinetic', 'TEST H3 Fence Party Kinetic', true, 'TEST-SECRET-REMARK', null);
  insert into public.bookings (id, tenant_id, module, booking_ref, direction, booking_party_id, pod_agent_id, pol, pod, vessel_name, voyage_no,
                               mbl_no, mbl_date, shipping_line, hold_reason, cancel_reason, void_reason) values
    (br, r, 'nvocc', 'TEST-H3-RKS-1', 'Export', pr_::text, null, 'INNSA', 'AEJEA', 'TEST VESSEL', 'T1',
     'TEST-SECRET-MBL', current_date, 'TEST-SECRET-LINE', 'TEST-SECRET-HOLD', 'TEST-SECRET-CANCEL', 'TEST-SECRET-VOID'),
    (bk, k, 'nvocc', 'TEST-H3-KL-1', 'Export', pk::text, ag, 'INNSA', 'AEJEA', 'TEST VESSEL', 'T1',
     'TEST-SECRET-MBL', current_date, 'TEST-SECRET-LINE', 'TEST-SECRET-HOLD', null, null);
  insert into public.bl_state (booking_id, tenant_id, bl_number, mbl_number) values
    (br, r, 'TEST-HBL-R', 'TEST-SECRET-MBL'), (bk, k, 'TEST-HBL-K', 'TEST-SECRET-MBL');
  insert into public.bls (tenant_id, booking_id, role, bl_number, mbl_number, carrier_name, carrier_booking_no) values
    (k, bk, 'House', 'TEST-HBL-K', 'TEST-SECRET-MBL', 'TEST-SECRET-LINE', 'TEST-SECRET-CARRIERBKG');
  insert into public.booking_milestones (tenant_id, booking_id, key, completed_at) values (r, br, 'booked', now()), (k, bk, 'booked', now());
  insert into public.booking_documents (tenant_id, booking_id, doc_type, status, storage_path, uploaded_at) values
    (r, br, 'CRO', 'uploaded', br::text || '/CRO/test.pdf', now()),
    (k, bk, 'CRO', 'uploaded', bk::text || '/CRO/test.pdf', now()),
    (k, bk, 'Line MBL release copy', 'uploaded', bk::text || '/Line_MBL/test.pdf', now()),
    (k, bk, 'TDS_LETTER', 'uploaded', bk::text || '/TDS/test.pdf', now());
  insert into public.kl_delivery_orders (tenant_id, booking_id, do_no, deliver_to, valid_till, void_reason) values
    (k, bk, 'TEST-DO-1', 'TEST CONSIGNEE', current_date + 5, 'TEST-SECRET-VOID');
  insert into public.invoices (id, tenant_id, type, series, party_id, booking_id, doc_kind, status, published_to_portal, locked_at, invoice_date,
                               currency, grand_total, total_inr, is_test, invoice_no, notes, remarks, rate_source_note, pdf_path) values
    (ir, r, 'AR', 'TEST', pr_, br, 'Tax Invoice', 'Sent', true, now(), current_date - 3, 'INR', 1000, 1000, true, 'TEST-H3-INV-R',
     'TEST-SECRET-NOTE', 'TEST-SECRET-REMARK', 'TEST-SECRET-RATESRC', 'test/r.pdf'),
    (ik, k, 'AR', 'TEST', pk, bk, 'Tax Invoice', 'Sent', true, now(), current_date - 3, 'INR', 2000, 2000, false, 'TEST-H3-INV-K',
     'TEST-SECRET-NOTE', 'TEST-SECRET-REMARK', 'TEST-SECRET-RATESRC', 'test/k.pdf');
  insert into public.invoice_lines (tenant_id, invoice_id, line_no, particulars, rate, amount, rate_source) values
    (r, ir, 1, 'TEST Ocean freight', 1000, 1000, 'TEST-SECRET-RATESRC'), (k, ik, 1, 'TEST Ocean freight', 2000, 2000, 'TEST-SECRET-RATESRC');
  insert into public.profiles (id, email, name, status, role, tenant_id) values
    (ur, 'test-h3-rks@example.invalid', 'TEST H3 RKS customer', 'Active', 'customer', r),
    (uk, 'test-h3-kl@example.invalid', 'TEST H3 Kinetic customer', 'Active', 'customer', k),
    (ua, 'test-h3-agent@example.invalid', 'TEST H3 Kinetic agent', 'Active', 'agent', k);
  insert into public.portal_accounts (user_id, tenant_id, kind, party_id, agent_id, portal_role, is_test) values
    (ur, r, 'customer', pr_, null, 'Admin', true), (uk, k, 'customer', pk, null, 'Admin', true), (ua, k, 'agent', null, ag, 'Admin', true);
  insert into ids values ('br', br), ('bk', bk), ('ir', ir), ('ik', ik), ('ur', ur), ('uk', uk), ('ua', ua);
end $$;
set local session_replication_role = origin;

-- Staff: the RKS Admin, and the first RKS staff login that reads invoices without being Admin (Accounts) --------------------------------------
do $$
declare m record;
begin
  insert into ids values ('admin', '594349ec-eea9-40e1-82c9-3cf75ec36ac2');
  for m in select mm.user_id from public.memberships mm join public.profiles p on p.id = mm.user_id
            where mm.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and mm.role = 'staff' and p.status = 'Active' order by mm.created_at loop
    perform set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true);
    perform set_config('request.headers', '{"x-sd-company":"rks"}', true);
    if public.can_read_invoices() and not public.is_admin() then insert into ids values ('accounts', m.user_id); exit; end if;
  end loop;
end $$;

-- A staff snapshot as a login and company header
create function pg_temp.as_staff(p_key text, p_company text, p_phase text) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select v from ids where k = p_key), 'role', 'authenticated')::text, true);
  perform set_config('request.headers', json_build_object('x-sd-company', p_company)::text, true);
  execute 'set local role authenticated';
  perform pg_temp.snap(p_key || '@' || p_company, p_phase);
  execute 'reset role';
end $f$;
select pg_temp.as_staff('admin', 'rks', 'before'), pg_temp.as_staff('admin', 'kinetic', 'before'), pg_temp.as_staff('accounts', 'rks', 'before');

-- A. The hole, before 2820: the TEST Kinetic customer reads secrets directly
select set_config('request.jwt.claims', json_build_object('sub', (select v from ids where k = 'uk'), 'role', 'authenticated')::text, true);
select set_config('request.headers', '{"x-sd-company":"kinetic"}', true);
set local role authenticated;
insert into pr (check_name, ok, detail)
select 'A. before 2820 a portal login reads MBL/line/hold directly (the hole)', count(*) > 0, string_agg(mbl_no || ' / ' || shipping_line || ' / ' || hold_reason, ', ')
  from public.bookings where mbl_no = 'TEST-SECRET-MBL';
insert into pr (check_name, ok, detail)
select 'A. before 2820 a portal login reads invoice notes directly (the hole)', count(*) > 0, string_agg(notes, ', ') from public.invoices where notes = 'TEST-SECRET-NOTE';
reset role;

-- >>> 2820_sec_portal_fence.sql goes here (the run on live pastes it in; leave it out after 2820 is applied) <<<

-- B and C: each TEST portal login, in its own company and with the other company's header ---------------------------------------------------
create function pg_temp.portal_checks(p_key text, p_company text, p_own boolean) returns void language plpgsql as $f$
declare t text; v_n bigint; v_j text; v_label text := p_key || '@' || p_company;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select v from ids where k = p_key), 'role', 'authenticated')::text, true);
  perform set_config('request.headers', json_build_object('x-sd-company', p_company)::text, true);
  execute 'set local role authenticated';
  foreach t in array array['bookings', 'bl_state', 'bls', 'invoices', 'invoice_lines', 'booking_containers', 'kl_delivery_orders',
                           'parties', 'booking_documents', 'booking_milestones'] loop
    execute format('select count(*) from public.%I', t) into v_n;
    insert into pr (check_name, ok, detail) values ('B. ' || v_label || ' direct select ' || t || ' = 0 rows', v_n = 0, v_n::text);
  end loop;
  -- C. the new functions
  select count(*), coalesce(string_agg(to_jsonb(x)::text, ' '), '') into v_n, v_j from public.portal_my_bookings() x;
  insert into pr (check_name, ok, detail) values ('C. ' || v_label || ' portal_my_bookings own rows', case when p_own then v_n = 1 else v_n = 0 end, v_n || ' ' || left(v_j, 160));
  insert into pr (check_name, ok, detail) values ('C. ' || v_label || ' portal_my_bookings no secret', v_j !~ 'TEST-SECRET', null);
  select count(*) into v_n from public.portal_my_milestones();
  insert into pr (check_name, ok, detail) values ('C. ' || v_label || ' portal_my_milestones own rows', case when p_own then v_n = 1 else v_n = 0 end, v_n::text);
  select count(*), coalesce(string_agg(x.doc_type, ', '), '') into v_n, v_j from public.portal_my_documents() x;
  insert into pr (check_name, ok, detail) values ('C. ' || v_label || ' portal_my_documents: CRO only (no MBL copy, no TDS letter)',
    case when p_own then v_n = 1 and v_j = 'CRO' else v_n = 0 end, v_n || ' ' || v_j);
  select count(*), coalesce(string_agg(to_jsonb(x)::text, ' '), '') into v_n, v_j from public.portal_my_invoices() x;
  insert into pr (check_name, ok, detail) values ('C. ' || v_label || ' portal_my_invoices',
    case when p_own and p_key <> 'ua' then v_n = 1 else v_n = 0 end, v_n || ' ' || left(v_j, 160));
  insert into pr (check_name, ok, detail) values ('C. ' || v_label || ' portal_my_invoices no secret', v_j !~ 'TEST-SECRET', null);
  select count(*) into v_n from public.portal_invoice_file((select v from ids where k = case when p_key = 'ur' then 'ir' else 'ik' end));
  insert into pr (check_name, ok, detail) values ('C. ' || v_label || ' portal_invoice_file (download)', case when p_own and p_key <> 'ua' then v_n = 1 else v_n = 0 end, v_n::text);
  execute 'reset role';
end $f$;

select pg_temp.portal_checks('ur', 'rks', true), pg_temp.portal_checks('ur', 'kinetic', false),
       pg_temp.portal_checks('uk', 'kinetic', true), pg_temp.portal_checks('uk', 'rks', false),
       pg_temp.portal_checks('ua', 'kinetic', true);

-- C. document downloads: the CRO opens, the MBL copy and the TDS letter do not (Kinetic customer)
create temp table docs on commit drop as select id, doc_type from public.booking_documents where booking_id = (select v from ids where k = 'bk');
grant select on docs to authenticated;
select set_config('request.jwt.claims', json_build_object('sub', (select v from ids where k = 'uk'), 'role', 'authenticated')::text, true);
select set_config('request.headers', '{"x-sd-company":"kinetic"}', true);
set local role authenticated;
insert into pr (check_name, ok, detail)
select 'C. download: CRO opens, MBL copy and TDS letter refused',
       bool_and((select count(*) from public.portal_booking_document_file(d.id)) = case when d.doc_type = 'CRO' then 1 else 0 end),
       string_agg(d.doc_type || '=' || (select count(*) from public.portal_booking_document_file(d.id)), ', ')
  from docs d;
-- C. the existing Kinetic customer functions carry no secret either
insert into pr (check_name, ok, detail)
select 'C. kl_customer_my_bookings / kl_customer_booking / kl_customer_invoices: no secret',
       (select coalesce(string_agg(to_jsonb(x)::text, ' '), '') from public.kl_customer_my_bookings() x) || coalesce(public.kl_customer_booking((select v from ids where k = 'bk'))::text, '')
       || (select coalesce(string_agg(to_jsonb(x)::text, ' '), '') from public.kl_customer_invoices(null::uuid) x) !~ 'TEST-SECRET',
       (select count(*) from public.kl_customer_my_bookings())::text || ' bookings';
reset role;
select set_config('request.jwt.claims', json_build_object('sub', (select v from ids where k = 'ua'), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into pr (check_name, ok, detail)
select 'C. kl_agent_my_bookings: own TEST booking, no secret',
       count(*) = 1 and coalesce(string_agg(to_jsonb(x)::text, ' '), '') !~ 'TEST-SECRET', count(*)::text
  from public.kl_agent_my_bookings() x where x.booking_ref = 'TEST-H3-KL-1';
reset role;
select set_config('request.jwt.claims', json_build_object('sub', (select v from ids where k = 'ur'), 'role', 'authenticated')::text, true);
select set_config('request.headers', '{"x-sd-company":"rks"}', true);
set local role authenticated;
insert into pr (check_name, ok, detail)
select 'C. rks_portal_invoices: own TEST invoice, no secret', count(*) = 1 and coalesce(string_agg(to_jsonb(x)::text, ' '), '') !~ 'TEST-SECRET', count(*)::text
  from public.rks_portal_invoices() x;
reset role;

-- D. staff see exactly what they saw before ---------------------------------------------------------------------------------------------------
select pg_temp.as_staff('admin', 'rks', 'after'), pg_temp.as_staff('admin', 'kinetic', 'after'), pg_temp.as_staff('accounts', 'rks', 'after');
insert into pr (check_name, ok, detail)
select 'D. ' || b.who || ' ' || b.tbl || ' unchanged', b.n = a.n and b.h = a.h, b.n || ' rows before, ' || a.n || ' after'
  from snap b join snap a on a.who = b.who and a.tbl = b.tbl and a.phase = 'after' where b.phase = 'before';
insert into pr (check_name, ok, detail) values ('D. an Accounts (non-Admin) login was found', exists (select 1 from ids where k = 'accounts'), (select v::text from ids where k = 'accounts'));

-- E. no portal function returns a section-3 column ---------------------------------------------------------------------------------------------
insert into pr (check_name, ok, detail)
select 'E. no portal function returns an MBL, line, reason, note, buy, margin or rate-source column', count(*) = 0, string_agg(p.proname, ', ')
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and (p.proname like 'portal\_%' or p.proname like 'rks\_portal\_%' or p.proname like 'kl\_customer\_%' or p.proname like 'kl\_agent\_%' or p.proname like 'kl\_portal\_%')
   and p.proname not like 'portal\_staff\_%'
   and pg_get_function_result(p.oid) ~* '\m(mbl[a-z_]*|shipping_line|carrier_name|hold_reason|cancel_reason|void_reason|delete_reason|notes|remarks|rate_source[a-z_]*|buy[a-z_]*|cost[a-z_]*|margin|profit|rebate|sanctions_note|tax_override_reason|zoho_exception_reason|note_reason[a-z_]*)\M';

-- Result, then roll everything back
do $$
declare v_ok int; v_all int; v_txt text;
begin
  select count(*) filter (where ok), count(*), string_agg(case when ok then 'ok   ' else 'FAIL ' end || check_name || coalesce(' [' || detail || ']', ''), E'\n' order by n)
    into v_ok, v_all, v_txt from pr;
  raise exception E'PROOF 2820: % of % ok (rolled back)\n%', v_ok, v_all, v_txt;
end $$;
