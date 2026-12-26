-- 3735: doors that stood open until the test of the joined round two. On a local copy; nothing is kept.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/access/open-doors-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true);
  update public.profiles set active_tenant_id = t where id = u and active_tenant_id is distinct from t;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ declare r text; begin execute q into r; return null; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
create function pg_temp.ok(c boolean, what text) returns void language plpgsql as $$ begin if c is not true then raise exception 'open door: %', what; end if; end $$;
do $$ declare
  kin uuid := (select id from tenants where company_kind = 'kinetic'); rks uuid := (select id from tenants where company_kind = 'rks');
  chi uuid := '0137b53c-1264-43df-82ca-938a564fc977'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; dha uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
  u uuid; ag uuid; ag2 uuid; pt uuid; rpt uuid; bk uuid; st uuid := gen_random_uuid(); ln uuid := gen_random_uuid(); iv uuid := gen_random_uuid(); riv uuid := gen_random_uuid(); ff uuid; n int; who uuid; k text; r text; c text; ob uuid;
begin
  select m.user_id into strict u from memberships m join profiles p on p.id = m.user_id where m.tenant_id = kin and p.status = 'Suspended' and m.role = 'staff' and p.name ~* '\mtest\M' order by 1 limit 1;
  select b.id, try_uuid(b.booking_party_id) into strict bk, pt from bookings b where b.tenant_id = kin and b.module = 'nvocc' and try_uuid(b.booking_party_id) is not null and jsonb_array_length(coalesce(b.container_details, '[]')) > 0 order by b.booking_ref limit 1;
  select id into strict ag from agents where tenant_id = kin order by id limit 1; select id into strict ag2 from agents where tenant_id = kin order by id offset 1 limit 1;
  select id into strict rpt from parties where tenant_id = rks order by id limit 1; select id into strict ff from ff_shipments where tenant_id = rks and deleted_at is null order by ref limit 1;
  set local session_replication_role = replica;
  update profiles set status = 'Active', role = 'customer' where id = u; delete from memberships where user_id = u; insert into memberships (user_id, tenant_id, role) values (u, kin, 'customer'), (u, rks, 'customer');
  delete from portal_accounts where user_id = u; insert into portal_accounts (user_id, tenant_id, kind, party_id, portal_role) values (u, kin, 'customer', pt, 'Admin'), (u, rks, 'customer', rpt, 'Viewer');
  insert into kl_settlements (id, tenant_id, agent_id, ref, month, currency, status, sent_at) values (st, kin, ag, 'TEST-SOA-1', date_trunc('month', current_date)::date, 'USD', 'sent', now());
  insert into kl_settlement_lines (id, tenant_id, settlement_id, side, kind, what, agent_collected, kinetic_due, agent_due, agent_says) values (ln, kin, st, 'Import', 'freight_collect', 'test', 1, 9, 2, 'pending');
  insert into invoices (id, tenant_id, booking_id, party_id, type, doc_kind, invoice_no, series, invoice_date, total_inr, grand_total, currency, status, locked_at, published_to_portal) values (iv, kin, bk, pt, 'AR', 'Tax Invoice', 'TEST-DOOR-1', 'TEST', current_date, 100, 100, 'INR', 'Sent', now(), true),
    (riv, rks, null, rpt, 'AR', 'Tax Invoice', 'TEST-DOOR-2', 'TEST', current_date, 100, 100, 'INR', 'Sent', now(), true);
  insert into issued_invoice_copies (invoice_id, tenant_id, path, snap, saved_by, saved_by_name) values (iv, kin, 'k/secret.pdf', '{}', sid, 'Test');
  insert into ff_reuse_history (tenant_id, ff_shipment_id, old_values, new_values, reason, approved_by_name, applied_directly) values (rks, ff, '{"shipment":{"customer_name":"Old name","sell_amount":7999001},"agent_rates":[{"buy_rate":7999002}]}', '{}', 'test', 'Test', true);
  insert into quotes (tenant_id, buy_total, sell_total, status) values (kin, 7999002, 7999003, 'Draft'), (rks, 7999002, 7999003, 'Draft');
  insert into quotations (tenant_id, quote_no, customer_name, margin_pct) values (kin, 'TEST-Q1', 'Test', 7), (rks, 'TEST-Q2', 'Test', 7);
  update ff_shipments set quoted_sell = 7999004 where id = ff;
  insert into employee_pay (tenant_id, employee_id, salary_monthly_inr) values (kin, 'test-door', 1);
  set local session_replication_role = origin;

  -- 1. the agent's statement
  foreach k in array array['customer Admin', 'customer Viewer', 'agent Viewer', 'agent Operations', 'other agent Admin'] loop
    update portal_accounts set kind = split_part(replace(k, 'other ', ''), ' ', 1), portal_role = regexp_replace(k, '^.* ', ''), party_id = case when k like 'customer%' then pt end, agent_id = case when k like 'other%' then ag2 when k like 'agent%' then ag end where user_id = u and tenant_id = kin;
    perform pg_temp.be(u, kin);
    perform pg_temp.ok(pg_temp.err(format('select kl_settlement_balance(%L)', st)) like '42501%', k || ' reads the balance of a statement');
    perform pg_temp.ok(pg_temp.err(format('select kl_settlement_agent_answer(%L, true, null)', ln)) like '42501%', k || ' answers in the name of the agent');
    perform set_config('role', 'postgres', true);
  end loop;
  foreach who in array array[chi, sud, dha] loop perform pg_temp.be(who, kin);
    perform pg_temp.ok(pg_temp.err(format('select kl_settlement_balance(%L)', st)) like '42501%', 'staff read the balance of a statement');
    perform pg_temp.ok(pg_temp.err(format('select kl_settlement_agent_answer(%L, true, null)', ln)) like '42501%', 'staff answer in the name of the agent');
    perform set_config('role', 'postgres', true); end loop;
  update portal_accounts set kind = 'agent', portal_role = 'Accounts', party_id = null, agent_id = ag where user_id = u and tenant_id = kin; perform pg_temp.be(u, kin);
  perform pg_temp.ok((kl_settlement_balance(st) ->> 'net')::numeric = 7, 'his own Accounts login must see the balance');
  perform kl_settlement_agent_answer(ln, true, null); perform set_config('role', 'postgres', true); perform pg_temp.ok((select agent_says from kl_settlement_lines where id = ln) = 'agreed', 'his own answer must count');
  perform pg_temp.be(sid, kin); perform pg_temp.ok((kl_settlement_balance(st) ->> 'net')::numeric = 7, 'an Admin must see the balance'); perform set_config('role', 'postgres', true);
  raise notice 'ok the agent''s statement';

  -- 2. what a booking was before its number was used again
  foreach who in array array[chi, sud, dha] loop perform pg_temp.be(who, rks);
    select count(*) into n from ff_reuse_history; perform pg_temp.ok(n = 0, 'staff read the full old copy');
    select x.old_values::text into r from rks_previous_uses(ff) x; perform pg_temp.ok(r like '%Old name%' and r !~ '79990', 'staff see the old booking without amounts: ' || coalesce(r, 'nothing'));
    perform set_config('role', 'postgres', true); end loop;
  perform pg_temp.be(sid, rks); select count(*) into n from ff_reuse_history; perform pg_temp.ok(n = 1, 'an Admin reads the full old copy'); perform set_config('role', 'postgres', true);
  raise notice 'ok previous use';

  -- 3 and 5. old quotes, the quoted sell
  foreach who in array array[chi, sud, dha] loop foreach ob in array array[kin, rks] loop perform pg_temp.be(who, ob);
    select (select count(*) from quotes) + (select count(*) from quotations) into n; perform pg_temp.ok(n = 0, 'staff read the old quotes');
    update quotes set buy_total = 1; get diagnostics n = row_count; perform pg_temp.ok(n = 0, 'staff change the buy of an old quote');
    perform set_config('role', 'postgres', true); end loop;
    perform pg_temp.be(who, rks); perform pg_temp.ok(ff_discount_reference(ff) is null, 'staff read the quoted sell'); perform set_config('role', 'postgres', true); end loop;
  perform pg_temp.be(sid, rks); perform pg_temp.ok((select count(*) from quotes) = 1 and (select count(*) from quotations) >= 1 and ff_discount_reference(ff) = 7999004, 'an Admin reads them');
  perform pg_temp.ok(request_discount(ff, 7999004, null) = 'applied', 'the discount still finds its reference'); perform set_config('role', 'postgres', true);
  raise notice 'ok old quotes and the quoted sell';

  -- 4. statement of an RKS customer login
  foreach k in array array['Admin', 'Accounts', 'Operations', 'Viewer'] loop
    update portal_accounts set portal_role = k where user_id = u and tenant_id = rks; perform pg_temp.be(u, rks);
    select count(*) into n from account_statement(rpt) s where s.invoice_no = 'TEST-DOOR-2'; perform pg_temp.ok(n = 0, 'RKS customer ' || k || ' sees the statement');
    perform pg_temp.ok(rks_portal_statement(date '2020-01-01', current_date) is null and rks_portal_statement(null, null) is null, 'RKS customer ' || k || ' downloads the statement');
    perform pg_temp.ok(coalesce(pg_temp.err(format('select party_ledger(%L)', rpt)), '') <> '', 'RKS customer ' || k || ' reads our ledger'); perform set_config('role', 'postgres', true);
    perform pg_temp.be(u, rks); perform pg_temp.ok((select string_agg(t.portal_code, ',') from portal_accounts a left join tenants t on t.id = a.tenant_id) = 'rks', 'RKS customer ' || k || ': the older page must know the login is of RKS'); perform set_config('role', 'postgres', true);
    if k in ('Admin', 'Accounts') then perform pg_temp.be(u, rks); perform pg_temp.ok(exists (select 1 from rks_portal_invoices()), 'RKS customer ' || k || ' still sees the invoices'); perform set_config('role', 'postgres', true); end if;
    update portal_accounts set kind = 'customer', party_id = pt, agent_id = null, portal_role = k where user_id = u and tenant_id = kin; perform pg_temp.be(u, kin); -- Kinetic as before: by role
    perform pg_temp.ok(coalesce(rks_portal_statement(date '2020-01-01', current_date)::text like '%TEST-DOOR-1%', false) = (k in ('Admin', 'Accounts')), 'Kinetic customer ' || k || ', the statement'); perform set_config('role', 'postgres', true);
  end loop;
  perform pg_temp.be(sud, rks); perform pg_temp.ok(exists (select 1 from account_statement(rpt) s where s.invoice_no = 'TEST-DOOR-2'), 'Accounts must see the statement'); perform pg_temp.ok(party_ledger(rpt)::text like '%TEST-DOOR-2%', 'Accounts must see the ledger'); perform set_config('role', 'postgres', true);
  raise notice 'ok the statement of a customer';

  -- 6 and 7. small ones, for a customer login
  perform pg_temp.be(u, rks); perform pg_temp.ok(ff_discount_reference(ff) is null, 'a customer reads the quoted sell');
  foreach c in array array[format('select booking_reuse_blockers(%L)::text', ff), format('select agent_rates_context(%L)::text', ff), format('select rks_close_blockers(%L)::text', ff), format('select kl_portal_box_summary(%L)', bk)] loop perform pg_temp.ok(pg_temp.err(c) like '42501%', c); end loop;
  update portal_accounts set kind = 'customer', portal_role = 'Admin', party_id = pt, agent_id = null where user_id = u and tenant_id = kin; perform pg_temp.be(u, kin);
  foreach c in array array[format('select booking_vgm_missing(%L)', bk), 'select allocate_booking_ref()', 'select kl_next_no(''KLMTD'')', format('select issued_invoice_keep(%L, ''x'', ''{}'')', iv)] loop perform pg_temp.ok(pg_temp.err(c) like '42501%', c); end loop;
  foreach c in array array['doc_system_checks', 'bl_learned_blocked', 'bl_layout_hints'] loop execute 'select count(*) from ' || c into n; perform pg_temp.ok(n = 0, 'a customer reads ' || c); end loop;
  perform set_config('role', 'postgres', true);
  perform pg_temp.be(dha, kin); perform pg_temp.ok(pg_temp.err(format('select issued_invoice_keep(%L, ''x'', ''{}'')', iv)) like '42501%', 'Dhananjay gets the path of an invoice'); perform set_config('role', 'postgres', true);
  perform pg_temp.be(chi, kin); perform pg_temp.ok(pg_temp.err(format('select booking_vgm_missing(%L)', bk)) is null and pg_temp.err('select allocate_booking_ref()') is null, 'documents staff keep theirs'); perform set_config('role', 'postgres', true);
  insert into access_grants (tenant_id, user_id, key) values (kin, dha, 'hr.employees.view'), (kin, dha, 'hr.employees.use') on conflict do nothing;
  perform pg_temp.be(dha, kin); perform pg_temp.ok(can_write_hr() and (select count(*) from employee_pay) = 0, 'an old HR tick opens the pay at Kinetic'); perform set_config('role', 'postgres', true);
  perform pg_temp.be(sid, kin); perform pg_temp.ok((select count(*) from employee_pay where employee_id = 'test-door') = 1, 'an Admin reads the pay'); perform set_config('role', 'postgres', true);
  perform pg_temp.ok((select count(*) from pg_policies where policyname = 'salaries are for Admins') = 2, 'the rule on salaries stands');
  perform pg_temp.ok(not has_function_privilege('anon', '_nv_doc_never(text,text)', 'execute') and not has_function_privilege('anon', '_nv_doc_places()', 'execute'), 'word lists without a login');
  perform pg_temp.ok(not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ 'serialization_failure|40001'), 'a refusal the server repeats for ever');
  raise notice 'ok the small doors';
  -- a login that was closed: portal_staff_login_remove takes the portal account away, the person stays a customer of RKS
  delete from portal_accounts where user_id = u; delete from memberships where user_id = u; set local session_replication_role = replica; update profiles set tenant_id = rks, active_tenant_id = rks where id = u; set local session_replication_role = origin; perform pg_temp.be(u, rks);
  perform pg_temp.ok(portal_kind() is null and auth_tenant_id() = rks, 'the closed login still stands in RKS, as on the running system');
  foreach c in array array[format('select booking_reuse_blockers(%L)::text', ff), format('select agent_rates_context(%L)::text', ff), format('select booking_vgm_missing(%L)', bk), 'select allocate_booking_ref()', 'select kl_next_no(''KLMTD'')'] loop perform pg_temp.ok(pg_temp.err(c) like '42501%', 'closed login: ' || c); end loop;
  foreach c in array array['doc_system_checks', 'bl_learned_blocked', 'bl_layout_hints'] loop execute 'select count(*) from ' || c into n; perform pg_temp.ok(n = 0, 'a closed login reads ' || c); end loop;
  perform pg_temp.ok(ff_discount_reference(ff) is null and not exists (select 1 from rks_previous_uses(ff)), 'a closed login reads the quoted sell or the previous use'); perform set_config('role', 'postgres', true);
  raise notice 'ok a closed login';
end $$;
rollback;
