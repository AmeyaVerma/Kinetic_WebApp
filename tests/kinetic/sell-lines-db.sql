-- Costing inside Invoicing (4025) on a throwaway copy: Admin reads every line, Accounts the sell lines only, containers staff none, RKS as before. Everything rolls back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/sell-lines-db.sql
\set QUIET on
begin;
create function pg_temp.act(p_who uuid, p_ten uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true);
  update public.profiles set active_tenant_id = p_ten where id = p_who;
  perform set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.db() returns void language sql as $$ select set_config('role', 'postgres', true) $$;
create function pg_temp.eq(p_what text, a text, b text) returns void language plpgsql as $$ begin
  if a is distinct from b then raise exception 'FAILED %: got %, expected %', p_what, a, b; end if; raise notice 'ok   %', p_what; end $$;
create function pg_temp.no(p_what text, p_sql text, p_like text) returns void language plpgsql as $$ begin
  begin execute p_sql; exception when others then
    if sqlerrm ilike p_like then raise notice 'ok   %', p_what; return; end if;
    raise exception 'FAILED %: refused with "%"', p_what, sqlerrm; end;
  raise exception 'FAILED %: was allowed', p_what; end $$;
grant execute on all functions in schema pg_temp to authenticated;
do $t$
declare
  rks constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; kin constant uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  sid constant uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; sud constant uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; dha constant uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
  bk uuid; ff uuid; n text;
begin
  select id into bk from public.bookings where tenant_id = kin and module = 'nvocc' order by created_at desc limit 1;
  perform pg_temp.act(sid, kin);
  insert into public.booking_charges (booking_id, charge_name, type, amount, currency) values (bk, 'Test ocean freight', 'sell', 1000, 'USD'), (bk, 'Test haulage', 'buy', 400, 'USD'), (bk, 'Slot cost 20GP', 'buy', 300, 'USD'), (bk, 'Slot cost typed as sell', 'sell', 300, 'USD');
  perform pg_temp.eq('Admin reads all four', (select count(*)::text from public.booking_charge_lines where booking_id = bk and (charge_name like 'Test %' or charge_name like 'Slot cost%')), '4');
  perform pg_temp.act(sud, kin);
  perform pg_temp.eq('Accounts reads the sell line', (select string_agg(charge_name, ',') from public.booking_charge_lines where booking_id = bk and charge_name like 'Test %'), 'Test ocean freight');
  perform pg_temp.eq('no buy line of any booking', (select count(*)::text from public.booking_charge_lines where type <> 'sell'), '0');
  perform pg_temp.eq('no slot cost', (select count(*)::text from public.booking_charge_lines where charge_name ilike 'slot cost%'), '0');
  perform pg_temp.eq('nothing from the table itself', (select count(*)::text from public.booking_charges), '0');
  perform pg_temp.eq('nor from the slot tables', (select (select count(*) from public.kl_booking_slot_costs) + (select count(*) from public.kl_slot_rates))::text, '0');
  begin update public.booking_charges set amount = 1 where booking_id = bk; get diagnostics n = row_count; exception when insufficient_privilege then n := '0'; end;
  perform pg_temp.eq('and cannot change one', n, '0');
  perform pg_temp.act(dha, kin);
  perform pg_temp.eq('containers staff read none', (select count(*)::text from public.booking_charge_lines), '0');
  perform pg_temp.act(sud, rks);
  perform pg_temp.eq('RKS staff as before: none', (select count(*)::text from public.booking_charge_lines), '0');
end $t$;
rollback;
