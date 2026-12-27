#!/usr/bin/env bash
# Kinetic's reefer locals (SQL 4002): the rates of the tariff, who may see and change them, one booking's own rates, and two people saving at once. On a LOCAL copy only, nothing is kept: tests/invoice/reefer-db.sh <db>
set -euo pipefail
psql -XAtq -v ON_ERROR_STOP=1 -d "${1:?a local copy}" <<'SQL'
begin;
create function pg_temp.as_(p_name text, t uuid) returns void language plpgsql as $f$ declare u uuid := (select id from public.profiles where name = p_name); begin
  update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('app.auth_tenant_c', '', true);
end $f$;
create function pg_temp.no(q text, want text) returns void language plpgsql as $f$ begin
  begin execute q; exception when others then if sqlerrm !~* want then raise exception 'wrong refusal: %', sqlerrm; end if; return; end;
  raise exception 'not refused: %', q; end $f$;
do $$
declare kl uuid := (select id from tenants where portal_code = 'kinetic'); rks uuid := (select id from tenants where portal_code = 'rks'); c text := 'nsa-export-40rf'; s jsonb; v int; b uuid; other uuid; r jsonb; seen int; made int;
begin
  select id into b from bookings where tenant_id = kl order by created_at desc limit 1; select id into other from ff_shipments where tenant_id = rks and deleted_at is null limit 1;
  delete from lc_sheet_bookings where booking_id = b;
  perform pg_temp.as_('Siddharth Singh', kl); s := lc_sheet_get(c, b); v := (s ->> 'version')::int;
  assert s is not null and (s ->> 'can_edit')::boolean and s -> 'changes' = '{}', 'an Admin sees and may change';
  select rows into r from lc_sheets where code = c and version = 1; assert jsonb_array_length(r) = 21, '21 lines';
  assert (select sum((x ->> 'amount')::numeric) from jsonb_array_elements(r) x where x ->> 'currency' = 'INR') = 48500 + 5500 + 8000 + 5500 + 170 + 600 + 2500 + 5500 + 5500 + 6000 + 12000 + 15000 + 4000 + 2500, 'the rupee rates of the tariff';
  assert (select sum((x ->> 'amount')::numeric) from jsonb_array_elements(r) x where x ->> 'currency' = 'USD') = 10 + 15 + 100 + 200 + 200, 'the dollar rates of the tariff';
  assert (select count(*) from jsonb_array_elements(r) x where x -> 'amount' = 'null') = 2, 'two at actuals';
  -- one booking: only that line of that booking
  perform lc_sheet_booking_save(c, b, null, '{"thc":{"amount":45000,"currency":"INR"}}', 0); s := lc_sheet_get(c, b);
  assert s #>> '{changes,thc,amount}' = '45000' and (s ->> 'booking_version')::int = 1, 'kept'; assert lc_sheet_get(c) -> 'changes' = '{}', 'the standard is as it was';
  assert (select x ->> 'amount' from jsonb_array_elements(s -> 'rows') x where x ->> 'key' = 'thc') = (select x ->> 'amount' from jsonb_array_elements(lc_sheet_get(c) -> 'rows') x where x ->> 'key' = 'thc'), 'standard rows untouched';
  perform pg_temp.no(format('select lc_sheet_booking_save(%L, %L, null, ''{}'', 0)', c, b), 'while you were typing');
  perform pg_temp.no(format('select lc_sheet_booking_save(%L, %L, null, ''{"nope":{"amount":1}}'', 1)', c, b), 'no longer');
  perform pg_temp.no(format('select lc_sheet_booking_save(%L, %L, null, ''{"thc":{"amount":-5}}'', 1)', c, b), 'not an amount');
  perform pg_temp.no(format('select lc_sheet_booking_save(%L, null, %L, ''{}'', 0)', c, other), 'does not exist');
  perform lc_sheet_booking_save(c, b, null, '{}', 1); assert lc_sheet_get(c, b) -> 'changes' = '{}', 'back to the standard'; assert (select count(*) from lc_sheet_bookings where booking_id = b) = 2, 'both saves are kept';
  -- the standard: a new version, the old one stays
  s := lc_sheet_get(c); assert lc_sheet_save(c, jsonb_set(s -> 'rows', '{0,amount}', '49000'), s -> 'remarks', v) = v + 1, 'saved'; assert lc_sheet_get(c) #>> '{rows,0,amount}' = '49000', 'the new rate counts';
  assert (select rows from lc_sheets where code = c and version = v) = s -> 'rows', 'the old version is unchanged';
  perform pg_temp.no(format('select lc_sheet_save(%L, %L, ''[]'', %s)', c, s -> 'rows', v), 'while you were typing');
  perform pg_temp.no(format('select lc_sheet_save(%L, ''[]'', ''[]'', %s)', c, v + 1), 'cannot be saved');
  -- who
  perform pg_temp.as_('Siddharth Singh', rks); perform pg_temp.no(format('select lc_sheet_get(%L)', c), 'cannot open');
  for r in select to_jsonb(p) from profiles p join memberships m on m.user_id = p.id and m.tenant_id = kl loop
    perform pg_temp.as_(r ->> 'name', kl); if not is_staff() then continue; end if; seen := coalesce(seen, 0) + 1;
    if not is_admin() then made := coalesce(made, 0) + 1; perform pg_temp.no(format('select lc_sheet_save(%L, ''[]'', ''[]'', 1)', c), 'Only an Admin');
      if not can('acc.invoice.create.use') then perform pg_temp.no(format('select lc_sheet_booking_save(%L, %L, null, ''{}'', 2)', c, b), 'cannot change'); end if; end if;
  end loop;
  assert seen > 1 and made > 0, 'staff were tried';
  assert not has_table_privilege('authenticated', 'lc_sheets', 'select') and not has_table_privilege('authenticated', 'lc_sheet_bookings', 'insert') and not has_function_privilege('anon', 'lc_sheet_get(text,uuid,uuid)', 'execute'), 'only through the functions';
end $$;
rollback;
SQL
echo "reefer locals: database proof passed"
