-- 4016: the DO goes after the freight and the main local invoice; an additional local invoice can wait. Run on a local copy that has 4016; nothing is kept.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/payments/do-after-main-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = t where id = u; perform set_config('app.auth_tenant_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.me() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.want(ok boolean, t text) returns void language plpgsql as $$ begin if ok is not true then raise exception 'FAILED: %', t; end if; raise notice 'ok  %', t; end $$;
set client_min_messages = notice;
create temp table z(k text primary key, id uuid); grant all on z to public;
create function pg_temp.z(p text) returns uuid language sql as $$ select id from z where k = p $$;
insert into z select 'rks', tenant_id from ff_shipments where ref like 'RKSF%' limit 1;
insert into z select 'kl', id from tenants where kl_tenant(id) limit 1;
insert into z select 'chi', id from profiles where name like 'Chitra%' and role::text = 'staff'; insert into z select 'sid', id from profiles where name like 'Siddharth%' and role::text = 'admin' limit 1;
-- one invoice with one line, straight into the tables
create function pg_temp.inv(k text, t text, ff uuid, bk uuid, typ text, line text, paid boolean, mins int) returns uuid language plpgsql as $$ declare v uuid := gen_random_uuid(); begin
  perform pg_temp.me(); set local session_replication_role = replica;
  insert into invoices(id, tenant_id, ff_shipment_id, booking_id, type, doc_kind, status, made_in_erp, bill_type, series, seq, invoice_no, erp_ref, invoice_date, currency, fx_rate, subtotal, tax_total, total_inr, grand_total, paid_at, paid_approved_by, created_at)
    values (v, pg_temp.z(t), ff, bk, 'AR', case when paid then 'Tax Invoice' else 'Proforma' end, case when paid then 'Paid' else 'Draft' end, true, typ, 'T', 900000 + mins + case when bk is null then 0 else 50 end, 'T-'||k, 'T-'||k, current_date, 'INR', 1, 100, 18, 118, 118, case when paid then now() end, case when paid then 'Test' end, now() + make_interval(mins => mins));
  insert into invoice_lines(tenant_id, invoice_id, line_no, particulars, qty, rate, amount) values (pg_temp.z(t), v, 1, line, 1, 100, 100);
  set local session_replication_role = origin; delete from z where z.k = inv.k; insert into z values (inv.k, v); return v; end $$;
create function pg_temp.typ(k text, typ text) returns void language plpgsql as $$ begin perform pg_temp.me(); set local session_replication_role = replica; update invoices set bill_type = typ where id = pg_temp.z(k); set local session_replication_role = origin; end $$;
create function pg_temp.line(k text, l text) returns void language plpgsql as $$ begin perform pg_temp.me(); set local session_replication_role = replica; update invoice_lines set particulars = l where invoice_id = pg_temp.z(k); set local session_replication_role = origin; end $$;
create function pg_temp.pay(k text) returns void language plpgsql as $$ begin perform pg_temp.me(); set local session_replication_role = replica; update invoices set status = 'Paid', doc_kind = 'Tax Invoice', paid_at = now(), paid_approved_by = 'Test', paid_marked_by = 'Test' where id = pg_temp.z(k); set local session_replication_role = origin; end $$;
create function pg_temp.why(ff uuid, who text, t text) returns text language plpgsql as $$ declare r text; begin perform pg_temp.be(pg_temp.z(who), pg_temp.z(t)); r := rks_do_release_block(ff); perform pg_temp.me(); return r; end $$;

-- freight bookings of both companies
do $t$ declare c text; ff uuid; w text; j jsonb; e text; begin
  foreach c in array array['rks', 'kl'] loop
    select f.id into ff from ff_shipments f where f.tenant_id = pg_temp.z(c) and f.booking_type = 'Import' and f.deleted_at is null and f.parent_id is null and f.mode ilike 'sea%' and not coalesce(f.lc_closed, false) and f.closed_at is null and not coalesce(f.is_test, false)
      and _ff_tick_date(f.id, 'imp_do_release_cha') is null and not coalesce(f.on_hold, false) order by f.ref desc limit 1;
    perform pg_temp.want(ff is not null, c || ': there is an import to test on');
    set local session_replication_role = replica;
    update invoices set deleted_at = now() where ff_shipment_id = ff; update ff_shipments set hbl_freight_terms = 'Collect', pod_eta = current_date where id = ff; set local session_replication_role = origin;
    perform pg_temp.inv(c||'x', c, ff, null, 'additional_local', 'Port storage', false, 1);
    w := pg_temp.why(ff, 'chi', c); perform pg_temp.want(w like 'No invoice is raised%', c || ': an additional invoice alone counts as nothing made');
    perform pg_temp.inv(c||'f', c, ff, null, 'freight', 'Ocean freight charges', false, 2);
    w := pg_temp.why(ff, 'chi', c); perform pg_temp.want(w like '%local invoice is not made%' and w like '%T-'||c||'f%' and w not like '%T-'||c||'x%', c || ': then the main local is asked for, and the freight payment');
    perform pg_temp.inv(c||'l', c, ff, null, 'local', 'Terminal handling charges', false, 3);
    w := pg_temp.why(ff, 'chi', c); perform pg_temp.want(w = 'Payment is still pending on T-'||c||'f, T-'||c||'l.', c || ': freight and local both unpaid: both named, the additional not [' || w || ']');
    perform pg_temp.pay(c||'f'); w := pg_temp.why(ff, 'chi', c); perform pg_temp.want(w = 'Payment is still pending on T-'||c||'l.', c || ': freight paid, local not: still held');
    perform pg_temp.pay(c||'l'); w := pg_temp.why(ff, 'chi', c); perform pg_temp.want(w = '', c || ': both paid, additional open: free');
    perform pg_temp.want(_do_extra_open(ff) = 'T-'||c||'x', c || ': the open one is still named');
    insert into rks_invoice_approvals (tenant_id, invoice_id, doc_kind, status, fingerprint, sent_at) select tenant_id, id, 'Proforma', 'Approved', _rks_appr_fingerprint(id), now() from invoices where id = pg_temp.z(c||'x'); -- 4032: owed once approved
    perform pg_temp.want(exists (select 1 from _rks_owed(pg_temp.z(c)) o where o.ff_shipment_id = ff), c || ': and still owed by the customer');
    perform pg_temp.typ(c||'x', 'local'); w := pg_temp.why(ff, 'chi', c); perform pg_temp.want(w like '%T-'||c||'x%', c || ': a second invoice typed Local is waited for');
    perform pg_temp.typ(c||'x', 'additional_local'); perform pg_temp.line(c||'x', 'OCEAN FREIGHT CHARGES'); w := pg_temp.why(ff, 'chi', c); perform pg_temp.want(w like '%T-'||c||'x%', c || ': ocean freight on an additional invoice is waited for');
    perform pg_temp.line(c||'x', 'Freight certificate'); perform pg_temp.want(pg_temp.why(ff, 'chi', c) = '', c || ': a freight certificate is not freight');
    perform pg_temp.typ(c||'x', null); perform pg_temp.want(pg_temp.why(ff, 'chi', c) = '', c || ': no type, made first, but the other one is the Local: additional');
    perform pg_temp.typ(c||'l', null); perform pg_temp.want(pg_temp.why(ff, 'chi', c) = '' and not _do_extra_local(pg_temp.z(c||'l')), c || ': neither has a type: the one with terminal handling is the main one');
    perform pg_temp.line(c||'l', 'Import charges'); perform pg_temp.want(pg_temp.why(ff, 'chi', c) like '%T-'||c||'x%', c || ': no terminal handling on either: the first one is the main one, waited for');
    perform pg_temp.line(c||'l', 'Terminal handling charges'); perform pg_temp.line(c||'x', 'THC import'); perform pg_temp.want(pg_temp.why(ff, 'chi', c) like '%T-'||c||'x%', c || ': terminal handling on both: both waited for');
    perform pg_temp.line(c||'x', 'Port storage'); perform pg_temp.typ(c||'l', 'local');
    update invoices set created_at = now() + interval '1 hour' where id = pg_temp.z(c||'x'); perform pg_temp.want(pg_temp.why(ff, 'chi', c) = '', c || ': no type, made after the local: additional');
    perform pg_temp.line(c||'x', 'Detention MSCU1234567'); w := pg_temp.why(ff, 'chi', c); perform pg_temp.want((w <> '') = (c = 'kl'), c || ': detention only: waited for at Kinetic');
    perform pg_temp.line(c||'x', 'Port storage'); perform pg_temp.typ(c||'x', 'additional_local');
    perform pg_temp.be(pg_temp.z('chi'), pg_temp.z(c)); j := null;
    begin j := rks_delivery_orders(); exception when others then raise notice '% delivery orders: %', c, sqlerrm; end;
    perform pg_temp.me();
    perform pg_temp.want(exists (select 1 from jsonb_array_elements(j->'rows') r where r->>'id' = ff::text and (r->>'may_release')::boolean and r->>'extra_open' = 'T-'||c||'x'), c || ': Delivery orders: may go, the open one named');
    perform pg_temp.be(pg_temp.z('chi'), pg_temp.z(c));
    perform pg_temp.want(pg_temp.err(format('select tick_ff_step(%L, (select id from lifecycle_steps where code = ''imp_do_release_cha'' limit 1), current_date, null)', ff)) is null, c || ': Chitra releases the DO');
    perform pg_temp.me();
    perform pg_temp.want(_ff_tick_date(ff, 'imp_do_release_cha') is not null, c || ': it is ticked');
    perform pg_temp.want(coalesce(_portal_do_wait(ff), '') = '', c || ': the customer portal agrees');
  end loop;
end $t$;

-- Kinetic NVOCC import: the DO is free, the House BL still counts all
do $t$ declare b uuid; n int; begin
  select x.id into b from bookings x where x.tenant_id = pg_temp.z('kl') and x.module = 'nvocc' and x.direction = 'Import' and not coalesce(x.cancelled, false) order by x.created_at desc limit 1;
  set local session_replication_role = replica; update invoices set deleted_at = now() where booking_id = b; update bookings set freight_terms = 'Collect', is_test = false where id = b; set local session_replication_role = origin;
  perform pg_temp.inv('nx', 'kl', null, b, 'additional_local', 'Port storage', false, 1);
  perform pg_temp.want((select not ok from _kl_release_rows(b) where key = 'local'), 'nvocc: an additional invoice alone is not the local invoice');
  perform pg_temp.inv('nf', 'kl', null, b, 'freight', 'Ocean freight', true, 2); perform pg_temp.inv('nl', 'kl', null, b, 'local', 'Terminal handling charges', false, 3);
  perform pg_temp.want((select string_agg(ref, ',') from _kl_release_rows(b) where not ok and for_do and ref is not null) = 'T-nl', 'nvocc: the DO waits for the main local only');
  perform pg_temp.pay('nl');
  perform pg_temp.want(not exists (select 1 from _kl_release_rows(b) where part = 'money' and not ok and for_do and key not like 'olddet%'), 'nvocc: no money holds the DO');
  perform pg_temp.want((select string_agg(ref, ',') from _kl_release_rows(b) where not ok and for_bl and ref is not null) = 'T-nx', 'nvocc: the House BL still waits for it');
  perform pg_temp.typ('nx', 'detention'); perform pg_temp.want((select for_do from _kl_release_rows(b) where ref = 'T-nx'), 'nvocc: a detention invoice holds the DO');
end $t$;
select pg_temp.want(not has_function_privilege('authenticated', 'public._do_extra_open(uuid)', 'execute'), 'nobody calls the helpers from outside') where not has_function_privilege('authenticated', 'public._do_has_thc(uuid)', 'execute');
rollback;
