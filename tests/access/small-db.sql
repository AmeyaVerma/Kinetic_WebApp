-- A8, A9 (SQL 3633, 3634): the small switches of Kinetic and the two old quotation tables. On a local copy; nothing is kept.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/access/small-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = t where id = u; perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;

do $$ declare
  k uuid := (select id from tenants where company_kind = 'kinetic'); r uuid := (select id from tenants where company_kind = 'rks'); f uuid := (select id from tenants where company_kind = 'fedrex');
  sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; ame uuid := '03fa248f-d9df-4be8-b43b-8e43d22c40e2'; staff uuid[] := array['be7d3715-3883-4584-82d2-323e96d64cc8', '0137b53c-1264-43df-82ca-938a564fc977', '8b16fab2-7df4-442e-adf7-4275c75bc2cd'];
  p uuid; t uuid; u uuid; n int; s uuid; q uuid; lim numeric; held boolean; e text; yes int := 0; no int := 0;
begin
  insert into kl_settings (tenant_id, key, value) select k, x, 'true' from unnest(array['report_problem', 'mail_needs_sender', 'credit_limit_off', 'comment_tick']) x on conflict (tenant_id, key) do update set value = 'true';
  -- (a) a problem reported at Kinetic or RKS rings the person in the setting once; at Fedrex nobody
  foreach t in array array[k, r, f] loop
    select count(*) into n from notifications where type = 'problem_report' and user_id = ame and tenant_id = t;
    insert into problem_reports (tenant_id, user_id, page, note) values (t, staff[1], '/nvocc', 'TEST note');
    if (select count(*) from notifications where type = 'problem_report' and user_id = ame and tenant_id = t) - n <> (case when t = f then 0 else 1 end) then raise exception 'problem bell at %', t; end if;
  end loop;
  update security_settings set value = jsonb_build_object('user', sid) where key = 'problem_report_to';
  insert into problem_reports (tenant_id, user_id, page, note) values (k, staff[1], '/nvocc', 'TEST other person');
  if not exists (select 1 from notifications where type = 'problem_report' and user_id = sid and tenant_id = k and body = 'TEST other person') then raise exception 'the person in the setting was not used'; end if;
  -- (c) no new mail at Kinetic and RKS, sign-in codes still go, Fedrex as before; a connected mailbox opens it again
  insert into notification_outbox (tenant_id, event_type, recipient, subject, body) select x, y, 'a@sample.example', 'TEST mail', 'b' from unnest(array[k, r, f]) x, unnest(array['sample', 'otp']) y;
  if (select count(*) from notification_outbox where subject = 'TEST mail' and event_type = 'otp') <> 3 then raise exception 'a sign-in code was stopped'; end if;
  if (select array_agg(tenant_id) from notification_outbox where subject = 'TEST mail' and event_type = 'sample') <> array[f] then raise exception 'mail queue'; end if;
  update kl_settings set value = 'true' where tenant_id = k and key = 'mailbox_connected';
  insert into notification_outbox (tenant_id, event_type, recipient, subject, body) values (k, 'sample', 'a@sample.example', 'TEST mail 2', 'b');
  if not exists (select 1 from notification_outbox where subject = 'TEST mail 2') then raise exception 'a connected mailbox sends nothing'; end if;
  -- (d) a typed limit of 1 stops nobody at Kinetic and RKS; at Fedrex it does as before; cash in advance is not touched
  foreach t in array array[k, r, f] loop
    select i.party_id into p from invoices i where i.tenant_id = t and i.paid_at is null and i.deleted_at is null and not i.is_test and i.total_inr > 1 and i.party_id is not null and coalesce(i.status, '') <> 'Cancelled' limit 1;
    n := 1; if p is null then n := 0; select id into p from parties where tenant_id = t limit 1; end if; if p is null then select id into p from parties limit 1; end if; -- Fedrex may have no open invoice: then only the limit itself is looked at
    insert into customer_accounts (tenant_id, party_id) select t, p where not exists (select 1 from customer_accounts where tenant_id = t and party_id = p);
    update customer_accounts set credit_limit = 1, credit_currency = 'INR', cash_in_advance_only = false where tenant_id = t and party_id = p;
    select over_limit, limit_inr into held, lim from credit_position(p, t);
    if (n = 1 and held is distinct from (t = f)) or (lim is not null) <> (t = f) then raise exception 'credit at %: % %', t, held, lim; end if;
  end loop;
  -- (e) a comment on a freight booking needs its tick at Kinetic
  select id into s from ff_shipments where tenant_id = k and deleted_at is null limit 1;
  foreach u in array staff || sid loop
    perform pg_temp.be(u, k); held := can('rb.comments.use'); e := pg_temp.err(format('select add_record_comment(''ff_shipments'', %L, ''TEST'', ''{}''::uuid[])', s));
    if (e is null) <> held then raise exception 'comment of %: tick %, answer %', u, held, e; end if;
    if held then yes := yes + 1; else no := no + 1; end if;
  end loop;
  perform pg_temp.root(); if yes < 2 then raise exception 'comments: % may, % may not', yes, no; end if;
  -- (f) one lowest margin per company: Admins of the open company only, and a change stays in that company
  perform pg_temp.be(sid, k); if min_margin_pct() is null then raise exception 'no margin at Kinetic'; end if;
  update security_settings set value = '7' where key like 'min\_margin\_pct:%'; if min_margin_pct() <> 7 then raise exception 'margin not changed'; end if;
  perform pg_temp.be(sid, r); if min_margin_pct() is distinct from 10 then raise exception 'RKS margin moved: %', min_margin_pct(); end if;
  perform pg_temp.be(staff[1], k); if min_margin_pct() is not null then raise exception 'staff read the margin'; end if; perform pg_temp.root();
  -- A9: vendor names and amounts on the old quotations: Admins at RKS and Kinetic, Fedrex by its own rights
  foreach t in array array[k, r, f] loop
    insert into quotations (tenant_id, quote_no, customer_name) values (t, 'TEST-Q', 'Sample Customer') returning id into q;
    insert into quotation_lines (tenant_id, quotation_id, kind, description, vendor_name, amount) values (t, q, 'cost', 'Sample', 'Sample Vendor', 5);
    insert into quotation_vendor_quotes (tenant_id, quotation_id, vendor_name, amount) values (t, q, 'Sample Vendor', 5);
    foreach u in array staff || sid loop
      if not exists (select 1 from memberships where user_id = u and tenant_id = t) then continue; end if;
      perform pg_temp.be(u, t); held := case when t = f then can_read_ff() else u = sid end;
      if (select count(*) from quotation_lines where quotation_id = q) + (select count(*) from quotation_vendor_quotes where quotation_id = q) <> (case when held then 2 else 0 end) then raise exception 'old quotations at % by %', t, u; end if;
      e := pg_temp.err(format('insert into quotation_vendor_quotes (tenant_id, quotation_id, vendor_name, amount) values (%L, %L, ''x'', 1)', t, q));
      if (e is null) <> (case when t = f then can_write_ff() else u = sid end) then raise exception 'write at % by %: %', t, u, e; end if;
      perform pg_temp.root(); delete from quotation_vendor_quotes where vendor_name = 'x';
    end loop;
  end loop;
end $$;
rollback;
\echo small switches: all right
