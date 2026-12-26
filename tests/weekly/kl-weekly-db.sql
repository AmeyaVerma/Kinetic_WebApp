-- A5 (SQL 3626): the weekly check for Kinetic. One fault per rule is planted on a local copy: it appears, and is gone when it is repaired. Nothing is kept. Sample values.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/weekly/kl-weekly-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = t where id = u; perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.keys(p_rule text) returns text[] language sql as $$ select coalesce(array_agg(coalesce(f.item_key, 'FAILED ' || f.failed) order by f.item_key), '{}') from public._rks_check_facts((select id from tenants where company_kind = 'kinetic'), current_date) f where f.rule = p_rule $$;
-- plant (or repair) with q: exactly p_new keys come (or go), nothing else of the rule moves; taking q back brings the old list back
create function pg_temp.plant(p_rule text, p_new int, q text) returns void language plpgsql as $$ declare a text[] := pg_temp.keys(p_rule); b text[]; n int; r text; begin
  begin
    perform set_config('session_replication_role', 'replica', true); execute q; perform set_config('session_replication_role', 'origin', true);
    b := pg_temp.keys(p_rule);
    raise exception 'undo';
  exception when others then if sqlerrm <> 'undo' then raise exception '%: %', p_rule, sqlerrm; end if; end;
  perform set_config('session_replication_role', 'origin', true);
  r := array_to_string(b, ' ');
  if r like '%FAILED%' then raise exception '% broke: %', p_rule, r; end if;
  select count(*) into n from (select unnest(b) except all select unnest(a)) x; if n <> greatest(p_new, 0) then raise exception '%: % came, not %: %', p_rule, n, p_new, r; end if;
  select count(*) into n from (select unnest(a) except all select unnest(b)) x; if n <> greatest(-p_new, 0) then raise exception '%: % went, not %: %', p_rule, n, -p_new, r; end if;
  if pg_temp.keys(p_rule) <> a then raise exception '%: the list did not come back', p_rule; end if;
end $$;
do $$ declare
  k uuid := (select id from tenants where company_kind = 'kinetic'); m text := format('%L', k); ag text; x text; f record; seen text[] := '{}'; v text;
  -- open bookings of the copy, by what they are: an import with every box back, an export at sea, two not sailed, freight
  imp text := (select format('%L', o.id) from _kl_chk_open(k, current_date) o join bookings b on b.id = o.id where o.direction = 'Import' and o.stage_no = 7 and o.etd < o.eta and o.arrived_on > o.eta and b.mbl_no is not null and exists (select 1 from invoices i where i.booking_id = o.id and i.deleted_at is null) order by o.ref desc limit 1);
  sea text := (select format('%L', o.id) from _kl_chk_open(k, current_date) o where o.direction = 'Export' and o.stage_no = 3 and o.eta is not null and o.boxes > 0 order by o.ref limit 1);
  arr text := (select format('%L', o.id) from _kl_chk_open(k, current_date) o where o.direction = 'Import' and o.stage_no = 5 and o.boxes > 0 order by o.ref limit 1);
  one text; box text;
begin
  if imp is null or sea is null or arr is null then raise exception 'the copy has no booking to plant on'; end if;
  ag := format('%L', (select id from agents where tenant_id = k limit 1));
  box := format('(select container_id from booking_containers where booking_id = %s order by container_id limit 1)', arr);
  perform pg_temp.plant('kl_dates', 1, 'update bookings set eta = etd - interval ''2 days'' where id = ' || imp);
  perform pg_temp.plant('kl_year', 1, 'update bookings set etd = etd - interval ''1 year'' where id = ' || imp);
  perform pg_temp.plant('kl_year', 1, 'update vessel_voyages set eta = ''1970-01-01'', pod_eta = ''1970-01-01'' where id = (select id from vessel_voyages where tenant_id = ' || m || ' and etd > ''2026-01-01'' and eta > etd limit 1)');
  perform pg_temp.plant('kl_no_mbl', 1, 'update bookings set mbl_no = '' '' where id = ' || imp);
  perform pg_temp.plant('kl_no_dates', 1, 'update bookings set eta = null, arrival_date = null where id = ' || sea);
  perform pg_temp.plant('kl_ask', -1, 'update bookings set eta = now() + interval ''9 days'' where id = ' || sea);
  perform pg_temp.plant('kl_no_agent', -1, format('update bookings set origin_agent_id = %s where id = %s', ag, imp));
  perform pg_temp.plant('kl_no_agent', -1, format('update bookings set pol = ''NHAVA SHEVA'' where id = %s', imp)); -- our own port needs none
  perform pg_temp.plant('kl_weight', 1, 'update bookings set gross_weight_kg = 100, net_weight_kg = 120 where id = ' || imp);
  perform pg_temp.plant('kl_weight', 1, 'update bookings set container_details = ''[{"containerNo":"TEST1234567","grossWeight":"100","netWeight":"120"}]'' where id = ' || imp);
  perform pg_temp.plant('kl_terms', 1, 'update bookings set freight_terms = null where id = ' || imp);
  perform pg_temp.plant('kl_bl_no_yes', 1, format('insert into bls (tenant_id, booking_id, role, bl_type, bl_number, status, current_fields) values (%s, %s, ''House'', ''Original'', ''TESTBL1'', ''Issued'', ''{}'')', m, imp));
  perform pg_temp.plant('kl_bl_gap', 2, format('insert into bls (tenant_id, booking_id, role, bl_type, bl_number, status, current_fields) values (%s, %s, ''House'', ''Draft'', (select left(max(bl_number), 8) || to_char(right(max(bl_number), 6)::int + 3, ''FM000000'') from bls where tenant_id = %s and bl_number ~ ''^KL[A-Z]{6}[0-9]{6}$''), ''Draft'', ''{}'')', m, imp, m));
  perform pg_temp.plant('kl_out_early', 1, format('insert into kl_delivery_orders (tenant_id, booking_id, do_no, version, issued_at, deliver_to, valid_till) values (%s, %s, ''TESTDO'', 1, now(), ''Sample'', current_date); update invoices set deleted_at = now() where booking_id = %s', m, imp, imp));
  perform pg_temp.plant('kl_passed', 1, format('insert into release_overrides (tenant_id, booking_id, reason, approved_by, approved_at, what) values (%s, %s, ''sample reason'', ''Sample Admin'', now(), ''DO''); update invoices set deleted_at = now() where booking_id = %s', m, imp, imp));
  perform pg_temp.plant('kl_mto', -1, format('update company_settings set mto_valid_till = current_date + 400 where tenant_id = %s', m));
  one := (select format('%L', item) from _kl_chk_bookings(k, current_date) where rule = 'kl_ff_terms' limit 1);
  if one is not null then perform pg_temp.plant('kl_ff_terms', -1, 'update ff_shipments set hbl_freight_terms = ''Collect'' where id = ' || one); end if;
  -- containers
  perform pg_temp.plant('kl_box_number', 1, format('update containers set container_no = ''TEST1234567'' where id = %s', box));
  perform pg_temp.plant('kl_box_twice', 2, format('insert into booking_containers (tenant_id, booking_id, container_id, size_group, released_at) values (%s, %s, %s, ''20GP'', now())', m, sea, box));
  perform pg_temp.plant('kl_box_count', 1, 'update bookings set container_qty = 9 where id = ' || imp);
  x := format('insert into container_activity_marks (tenant_id, booking_id, container_no, key, completed_at) select %s, %s, c.container_no, %%L, now() - interval ''%%s days'' from containers c where c.id = %s', m, arr, box);
  perform pg_temp.plant('kl_box_dates', 1, format(x, 'delivery', 9) || ';' || format(x, 'empty_return', 12));
  perform pg_temp.plant('kl_free_days', 1, 'update bookings set free_days = null, free_days_checked_at = null, free_days_dest = 5 where id = ' || arr || ';' || format(x, 'discharge', 2));
  perform pg_temp.plant('kl_free_days', 0, 'update bookings set free_days = null, free_days_checked_at = now(), free_days_dest = 5 where id = ' || arr || ';' || format(x, 'discharge', 2));
  perform pg_temp.plant('kl_box_late', 1, 'update bookings set free_days = null, free_days_checked_at = now(), free_days_dest = 5 where id = ' || arr || ';' || format(x, 'discharge', 8));
  perform pg_temp.plant('kl_detention', 0, 'update bookings set free_days = null, free_days_checked_at = now(), free_days_dest = 5 where id = ' || arr || ';' || format(x, 'discharge', 8));
  perform pg_temp.plant('kl_detention', 1, 'update bookings set free_days = null, free_days_checked_at = now(), free_days_dest = 5 where id = ' || arr || ';' || format(x, 'discharge', 30));
  perform pg_temp.plant('kl_detention', 1, 'update bookings set free_days = null, free_days_checked_at = now(), free_days_dest = 5 where id = ' || arr || ';' || format(x, 'discharge', 9) || ';' || format(x, 'empty_return', 1));
  perform pg_temp.plant('kl_customs', 1, format('insert into kl_customs_holds (tenant_id, booking_id, container_id, held_from, status, created_at) values (%s, %s, %s, current_date - 4, ''waiting'', now() - interval ''4 days'')', m, arr, box));
  perform pg_temp.plant('kl_closed_out', 1, format('insert into booking_milestones (tenant_id, booking_id, key, completed_at) values (%s, %s, ''lc_close'', now())', m, sea));
  -- money
  perform pg_temp.plant('kl_slot_cost', -1, format('insert into kl_booking_slot_costs (tenant_id, booking_id, box_type, boxes, rate, currency) values (%s, %s, ''20GP'', 1, 1, ''USD'')', m, imp));
  perform pg_temp.plant('kl_port_cost', -1, format('insert into sales_purchase_docs (tenant_id, booking_id, path, file_name, kind, uploaded_by, uploaded_by_name) values (%s, %s, ''t'', ''t'', ''local'', gen_random_uuid(), ''t'')', m, imp));
  perform pg_temp.plant('kl_no_invoice', 1, 'update invoices set deleted_at = now() where booking_id = ' || imp);
  perform pg_temp.plant('kl_soa', 1, format('insert into kl_settlements (tenant_id, agent_id, month, currency, status, ref) values (%s, %s, (date_trunc(''month'', now()) - interval ''2 months'')::date, ''USD'', ''sent'', ''TEST'')', m, ag));
  perform pg_temp.plant('kl_old_proforma', -1, format('update invoices set status = ''Cancelled'' where id = (select id from invoices where tenant_id = %s and doc_kind = ''Proforma'' and not made_in_erp and deleted_at is null limit 1)', m));
  one := (select format('%L', item) from _kl_chk_customers(k, current_date) where rule = 'kl_customer_blank' limit 1);
  if one is not null then perform pg_temp.plant('kl_customer_blank', -1, 'update parties set gst_none_confirmed_at = now(), address_line = ''Sample road'' where id = ' || one); end if;
  one := (select format('%L', item) from _kl_chk_customers(k, current_date) where rule = 'kl_kyc' limit 1);
  if one is not null then perform pg_temp.plant('kl_kyc', -1, format('insert into kyc_overrides (tenant_id, party_id, reason, granted_at, expires_at) values (%s, %s, ''sample'', now(), now() + interval ''5 days'')', m, one)); end if;
  -- the agents' months are the ones the SOA page shows
  perform pg_temp.be('594349ec-eea9-40e1-82c9-3cf75ec36ac2', k);
  v := (select md5(coalesce(string_agg(u::text, '|' order by u::text), '')) from kl_agents_unsettled() u); perform set_config('role', 'postgres', true);
  if v <> (select md5(coalesce(string_agg(u::text, '|' order by u::text), '')) from _kl_agents_unsettled(k) u) then raise exception 'the unsettled months differ from the SOA page'; end if;
  -- nothing of RKS or of an unconnected bank or Zoho
  if exists (select 1 from _rks_check_facts(k, current_date) z where z.rule in ('over_bank', 'bank_twice', 'bank_not_tied', 'not_in_zoho', 'not_in_erp', 'paid_open_zoho', 'no_zoho_item', 'lut_blank')) then raise exception 'a rule that waits for a connection spoke'; end if;
  if exists (select 1 from _rks_check_facts((select id from tenants where company_kind = 'rks'), current_date) z where z.rule like 'kl\_%') then raise exception 'a Kinetic rule at RKS'; end if;
  if exists (select 1 from _rks_check_facts((select id from tenants where company_kind = 'fedrex'), current_date)) then raise exception 'Fedrex has a report'; end if;
  raise notice 'ok one fault per rule';
end $$;
do $$ declare
  k uuid := (select id from tenants where company_kind = 'kinetic'); r uuid := (select id from tenants where company_kind = 'rks'); sid uuid := (select recipient from rks_check_settings s join tenants t on t.id = s.tenant_id and t.company_kind = 'kinetic');
  p uuid; id1 uuid; id2 uuid; n int; t0 timestamptz; w record; d date := current_date;
begin
  delete from rks_check_rows where tenant_id = k; delete from rks_check_reports where tenant_id = k; -- in the copy, inside this transaction only
  t0 := clock_timestamp(); id1 := _rks_check_make(k, 'weekly', d - 7);
  if clock_timestamp() - t0 > interval '1 second' then raise exception 'one run took %', clock_timestamp() - t0; end if;
  select count(*) into n from rks_check_rows where report_id = id1; if n = 0 or n <> (select count(distinct item_key) from rks_check_rows where report_id = id1) then raise exception 'rows: %', n; end if;
  -- a repaired value is called corrected a week later, once
  perform set_config('session_replication_role', 'replica', true); update bookings set net_weight_kg = null where tenant_id = k and net_weight_kg > gross_weight_kg; perform set_config('session_replication_role', 'origin', true);
  id2 := _rks_check_make(k, 'weekly', d);
  if (select string_agg(state, ',') from rks_check_rows where report_id = id2 and rule = 'kl_weight') <> 'fixed' then raise exception 'the repaired weight is not called corrected'; end if;
  -- the to-do line names the company
  delete from rks_check_rows where tenant_id = k and report_id = id2; delete from rks_check_reports where id = id2; perform rks_weekly_check();
  if not exists (select 1 from my_todos where user_id = sid and title like 'Kinetic weekly check%') then raise exception 'no to-do line'; end if;
  -- who reads: the reader with Kinetic open, nobody else
  perform pg_temp.be(sid, k); select count(*) into n from rks_check_rows where tenant_id = k; if n = 0 then raise exception 'the reader reads nothing'; end if;
  select * into w from rks_check_rows where state = 'open' and rule = 'kl_old_proforma' limit 1; perform rks_check_say_fine(w.id);
  if (select state from rks_check_rows where id = w.id) <> 'fine' then raise exception 'fine'; end if;
  perform pg_temp.be(sid, r); if exists (select 1 from rks_check_rows where tenant_id = k) then raise exception 'Kinetic rows with RKS open'; end if;
  perform set_config('role', 'postgres', true); n := 0;
  for p in select m.user_id from memberships m where m.tenant_id = k and m.user_id <> sid and exists (select 1 from profiles f where f.id = m.user_id) loop
    perform set_config('role', 'postgres', true);
    continue when pg_temp.err(format('select pg_temp.be(%L, %L)', p, k)) is not null;
    n := coalesce(n, 0) + 1; if auth.uid() is distinct from p or (exists (select 1 from rks_check_rows) or exists (select 1 from rks_check_reports) or exists (select 1 from rks_check_settings) or exists (select 1 from rks_check_fine)) then raise exception 'somebody else reads the report'; end if;
  end loop;
  if n < 5 then raise exception 'only % other people were tried', n; end if;
  -- To put right: Kinetic admins, no staff, not at RKS, no amounts and no money rule
  perform pg_temp.be('75e73303-a118-4169-a636-e74549d5e03e', k); select count(*) into n from to_put_right(); if n = 0 then raise exception 'an admin gets no list'; end if;
  if exists (select 1 from to_put_right() z where z.rule in ('kl_slot_cost', 'kl_detention', 'kl_passed') or z.what ~ '₹|USD ') then raise exception 'money in the list'; end if;
  perform pg_temp.be('75e73303-a118-4169-a636-e74549d5e03e', r); if pg_temp.err('select * from to_put_right()') is null then raise exception 'open at RKS'; end if;
  foreach p in array array['0137b53c-1264-43df-82ca-938a564fc977', 'be7d3715-3883-4584-82d2-323e96d64cc8', '8b16fab2-7df4-442e-adf7-4275c75bc2cd']::uuid[] loop
    perform pg_temp.be(p, k); if pg_temp.err('select * from to_put_right()') is null then raise exception 'staff open it'; end if;
    if pg_temp.err('select * from _kl_chk_money(''' || k || ''', current_date)') is null then raise exception 'a rule function is open'; end if;
  end loop;
  raise notice 'ok report, reader, admins'' list';
end $$;
rollback;
