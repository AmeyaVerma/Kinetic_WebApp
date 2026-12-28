-- A6 (SQL 3629): the morning summary for Kinetic. One line per rule is planted on a local copy: it appears, and goes when it is taken back. Nothing is kept. Sample values.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/morning/kl-morning-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = t where id = u; perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
-- the day in India: the summary goes by it, and the clock of the server is a day behind from midnight to 5.30
create function pg_temp.ist() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create function pg_temp.keys(p_rule text) returns text[] language sql as $$ select coalesce(array_agg(coalesce(f.item_key, 'FAILED ' || f.failed) order by f.item_key), '{}') from public._rks_morning_facts((select id from tenants where company_kind = 'kinetic'), pg_temp.ist()) f where f.rule = p_rule $$;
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
  k uuid := (select id from tenants where company_kind = 'kinetic'); m text := format('%L', k); ag text := format('%L', (select id from agents where tenant_id = (select id from tenants where company_kind = 'kinetic') limit 1)); x text; box text; q text; p text;
  imp text := (select format('%L', o.id) from _kl_chk_open(k, pg_temp.ist()) o where o.direction = 'Import' and o.stage_no = 7 and exists (select 1 from invoices i where i.booking_id = o.id and i.deleted_at is null) order by o.ref desc limit 1);
  sea text := (select format('%L', o.id) from _kl_chk_open(k, pg_temp.ist()) o where o.direction = 'Export' and o.stage_no = 3 and o.eta is not null and o.boxes > 0 order by o.ref limit 1);
  arr text := (select format('%L', o.id) from _kl_chk_open(k, pg_temp.ist()) o where o.direction = 'Import' and o.stage_no = 5 and o.boxes > 0 order by o.ref limit 1);
  exo text := (select format('%L', o.id) from _kl_chk_open(k, pg_temp.ist()) o where o.direction = 'Export' and o.stage_no = 0 order by o.ref limit 1);
  imo text := (select format('%L', o.id) from _kl_chk_open(k, pg_temp.ist()) o where o.direction = 'Import' and o.stage_no = 0 and o.boxes > 0 order by o.ref limit 1);
begin
  if imp is null or sea is null or arr is null or exo is null or imo is null then raise exception 'the copy has no booking to plant on'; end if;
  box := format('(select container_id from booking_containers where booking_id = %s order by container_id limit 1)', arr);
  x := format('insert into container_activity_marks (tenant_id, booking_id, container_no, key, completed_at) select %s, %s, c.container_no, %%L, now() - interval ''%%s days'' from containers c where c.id = %s', m, arr, box);
  p := 'update bookings set free_days = null, free_days_checked_at = now(), free_days_dest = 5 where id = ' || arr || ';update kl_settings set value = ''"2020-01-01"'' where key = ''box_notices_from'';';
  perform pg_temp.plant('mk_free_end', 1, p || format(x, 'discharge', 3));
  perform pg_temp.plant('mk_free_end', 0, p || format(x, 'discharge', 3) || ';' || format(x, 'empty_return', 1));
  perform pg_temp.plant('mk_free_days', 1, 'update bookings set free_days = null, free_days_checked_at = null, free_days_dest = 5 where id = ' || arr || ';' || format(x, 'discharge', 2));
  perform pg_temp.plant('mk_empties', 1, 'update bookings set free_days = null, free_days_checked_at = now(), free_days_dest = 60 where id = ' || arr || ';' || format(x, 'discharge', 12) || ';' || format(x, 'delivery', 9));
  perform pg_temp.plant('mk_repair', 1, format('insert into mnr_estimates (tenant_id, job_no, container_id, damage, charge_to, stage, version, created_at) values (%s, ''TEST-JOB'', %s, ''sample'', ''customer'', ''waiting_approval'', 1, now() - interval ''2 days'')', m, box));
  -- documents
  perform pg_temp.plant('mk_do_wait', -1, format('insert into kl_delivery_orders (tenant_id, booking_id, do_no, version, issued_at, deliver_to, valid_till) values (%s, %s, ''TESTDO'', 1, now(), ''Sample'', pg_temp.ist())', m, arr));
  q := format('insert into release_overrides (tenant_id, booking_id, reason, approved_by, approved_at) values (%s, %s, ''sample reason'', ''Sample Admin'', now()); insert into kl_do_checks (tenant_id, booking_id, hbl_surrendered_at, line_do_received_at) values (%s, %s, now(), now()) on conflict (booking_id) do update set hbl_surrendered_at = now(), line_do_received_at = now()', m, arr, m, arr);
  perform pg_temp.plant('mk_do_ready', 1, q); perform pg_temp.plant('mk_do_wait', -1, q);
  perform pg_temp.plant('mk_bl_wait', 1, format('insert into bls (tenant_id, booking_id, role, bl_type, bl_number, status, current_fields, issued_at) values (%s, %s, ''House'', ''Original'', ''TESTBL1'', ''Issued'', ''{}'', now())', m, sea));
  perform pg_temp.plant('mk_agent', 1, format('update bookings set freight_terms = ''Collect'' where id = %s', sea));
  -- voyages
  perform pg_temp.plant('mk_cutoff', 1, 'update bookings set planned_si_cutoff = now() where id = ' || exo);
  perform pg_temp.plant('mk_cutoff', 0, format('update bookings set planned_si_cutoff = now() where id = %s; insert into booking_milestones (tenant_id, booking_id, key, completed_at) values (%s, %s, ''lc_si'', now())', exo, m, exo));
  perform pg_temp.plant('mk_cutoff', 2, 'update bookings set planned_vgm_cutoff = now() + interval ''1 day'', planned_cy_cutoff = now() + interval ''1 day'' where id = ' || exo);
  perform pg_temp.plant('mk_ask', -1, 'update bookings set eta = now() + interval ''9 days'' where id = ' || sea);
  perform pg_temp.plant('mk_sails', 1, 'update bookings set etd = now() + interval ''1 day'' where id = ' || exo);
  perform pg_temp.plant('mk_arrives', 1, 'update bookings set etd = now() - interval ''3 days'', eta = now() + interval ''1 day'', shipped_on_board = pg_temp.ist() - 3 where id = ' || imo);
  -- accounts
  perform pg_temp.plant('mk_no_invoice', 1, 'update invoices set deleted_at = now() where booking_id = ' || imp);
  perform pg_temp.plant('mk_detention', 1, p || format(x, 'discharge', 30));
  perform pg_temp.plant('mk_soa', 1, format('insert into kl_settlements (tenant_id, agent_id, month, currency, status, ref) values (%s, %s, (date_trunc(''month'', now()) - interval ''1 month'')::date, ''USD'', ''sent'', ''TEST'')', m, ag));
  -- waiting for a yes
  perform pg_temp.plant('mk_bl_yes', 1, format('insert into approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, status, requested_by, requested_at, payload) values (%s, ''bl_draft_to_real'', ''t'', %s, ''TEST'', ''t'', ''Pending'', ''Sample'', now(), ''{"bl_type":"Original","bl_number":"TESTBL1"}'')', m, imp));
  perform pg_temp.plant('mk_pass', 1, format('insert into approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, status, requested_by, requested_at, payload) values (%s, ''do_release'', ''t'', %s, ''TEST'', ''t'', ''Pending'', ''Sample'', now(), ''{"what":"DO","reason":"sample"}'')', m, imp));
  perform pg_temp.plant('mk_customs', 1, format('insert into kl_customs_holds (tenant_id, booking_id, container_id, held_from, status) values (%s, %s, %s, pg_temp.ist(), ''waiting'')', m, arr, box));
  perform pg_temp.plant('mk_mto', -1, format('update company_settings set mto_insurance_till = pg_temp.ist() + 400 where tenant_id = %s', m));
  if exists (select 1 from _rks_morning_facts((select id from tenants where company_kind = 'rks'), pg_temp.ist()) z where z.rule like 'mk\_%') or exists (select 1 from _rks_morning_facts((select id from tenants where company_kind = 'fedrex'), pg_temp.ist())) then raise exception 'a Kinetic line at RKS, or a summary for Fedrex'; end if;
  if exists (select 1 from _rks_morning_facts(k, pg_temp.ist()) z where z.link is null or z.link !~ '^/') then raise exception 'a line opens nothing'; end if;
  raise notice 'ok one line per rule';
end $$;
do $$ declare k uuid := (select id from tenants where company_kind = 'kinetic'); r uuid := (select id from tenants where company_kind = 'rks'); sid uuid := (select recipient from rks_check_settings s join tenants t on t.id = s.tenant_id and t.company_kind = 'kinetic'); p uuid; id1 uuid; w record; n int; t0 timestamptz;
begin
  t0 := clock_timestamp(); perform rks_morning_summary(); if clock_timestamp() - t0 > interval '30 seconds' then raise exception 'the summaries of everybody took %', clock_timestamp() - t0; end if;
  select id into id1 from rks_check_reports where tenant_id = k and for_user = sid and kind = 'morning' and for_day = (now() at time zone 'Asia/Kolkata')::date and status = 'done'; if id1 is null then raise exception 'the job made none for Kinetic'; end if;
  perform pg_temp.be(sid, k); perform rks_morning_refresh();
  select * into w from rks_check_rows where report_id = id1 and state = 'open' and rule = 'mk_ask' limit 1; if w.id is null then raise exception 'no line to try'; end if;
  perform rks_check_say_fine(w.id); perform rks_morning_refresh();
  if (select state from rks_check_rows where id = w.id) <> 'fine' then raise exception '"This is fine" did not stay'; end if;
  foreach p in array array['2aee237f-6dc4-4a4a-8fc6-4d77839cd579', '75e73303-a118-4169-a636-e74549d5e03e', '03fa248f-d9df-4be8-b43b-8e43d22c40e2', '0137b53c-1264-43df-82ca-938a564fc977', 'be7d3715-3883-4584-82d2-323e96d64cc8', '8b16fab2-7df4-442e-adf7-4275c75bc2cd']::uuid[] loop
    perform set_config('role', 'postgres', true); continue when to_regclass('public.rks_morning_readers') is not null and _rks_morning_depts(k, p) is not null; -- 4015: they have their own, see all-readers-db.sql
    perform pg_temp.be(p, k); if pg_temp.err('select rks_morning_refresh()') is null then raise exception 'somebody else refreshed it'; end if;
    select count(*) into n from rks_check_rows; if n > 0 then raise exception 'somebody else reads it'; end if;
  end loop;
  raise notice 'ok reader, refresh, fine';
end $$;
rollback;
