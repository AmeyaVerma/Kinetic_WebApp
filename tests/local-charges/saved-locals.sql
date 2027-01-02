-- SQL 4098: the local charges saved on a Kinetic NVOCC booking. On a LOCAL copy: psql -d <copy> -f tests/local-charges/saved-locals.sql (rolled back)
\i tests/payments/people.sql
begin;
create temp table t_ (n text primary key, v jsonb); grant all on t_ to public;
create function pg_temp.bk(p_ref text, p_dir text, p_pol text, p_pod text, p_type text, p_n int) returns uuid language plpgsql security definer as $$ declare v uuid := gen_random_uuid(); p uuid; begin
  select id into p from parties where tenant_id = pg_temp.co('kinetic') limit 1;
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, container_type, container_qty, booking_party_id, booking_date, is_test) values (v, pg_temp.co('kinetic'), p_ref, 'nvocc', p_dir, p_pol, p_pod, p_type, p_n, p, current_date, true);
  perform pg_temp.keep(p_ref, v); perform pg_temp.keep('party', p); return v; end $$;
select pg_temp.bk('TEST-RF', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', '40RF', 1), pg_temp.bk('TEST-GP', 'Export', 'NHAVA SHEVA', 'SOHAR', '20GP', 3), pg_temp.bk('TEST-IM', 'Import', 'SOHAR', 'NHAVA SHEVA', '20GP', 2), pg_temp.bk('TEST-SH', 'Import', 'SOHAR', 'NHAVA SHEVA', '40RF', 1);
delete from lc_sheets where code = 'nsa-export-40rf' and version > 1;
create function pg_temp.get(n text) returns jsonb language sql as $$ select booking_locals_get(pg_temp.id(n)) $$;
create function pg_temp.fill(n text, have jsonb default '[]') returns jsonb language sql as $$ select lc_for_invoice(null::uuid, pg_temp.id(n), pg_temp.id('party'), current_date, null::uuid, have) $$;
create function pg_temp.row_(j jsonb, k text) returns jsonb language sql as $$ select r from jsonb_array_elements(j -> 'rows') r where r ->> 'key' = k $$;

-- the reefer tariff is where a 40' reefer export from Nhava Sheva starts
select pg_temp.be('sid');
select pg_temp.eq('reefer start', pg_temp.get('TEST-RF') ->> 'from', 'reefer'), pg_temp.yes('not saved', not (pg_temp.get('TEST-RF') ->> 'saved')::boolean);
select pg_temp.eq('ticked', (select string_agg(r ->> 'key', ',' order by n) from jsonb_array_elements(pg_temp.get('TEST-RF') -> 'rows') with ordinality z(r, n) where (r ->> 'on')::boolean), 'thc,bl-5,seal,muc,toll,reefer-doc,fuel');
select pg_temp.eq('1 x 40 reefer in INR', (select sum((l ->> 'qty')::numeric * (l ->> 'rate')::numeric) from jsonb_array_elements(pg_temp.fill('TEST-RF') -> 'lines') l where l ->> 'currency' = 'INR'), 57270::numeric);
select pg_temp.eq('and in USD', (select sum((l ->> 'qty')::numeric * (l ->> 'rate')::numeric) from jsonb_array_elements(pg_temp.fill('TEST-RF') -> 'lines') l where l ->> 'currency' = 'USD'), 25::numeric);
select pg_temp.yes('a reefer list waits for the button', (pg_temp.fill('TEST-RF') ->> 'hold')::boolean);
-- a booking with nothing standard says so; the other direction does not get the tariff
select pg_temp.eq('dry box, no standard', pg_temp.get('TEST-GP') ->> 'from', 'none'), pg_temp.yes('it says so', (pg_temp.get('TEST-GP') -> 'notes') ->> 0 like 'No standard local charges at%');
select pg_temp.yes('import is not the export tariff', pg_temp.get('TEST-IM') ->> 'from' <> 'reefer' and pg_temp.get('TEST-SH') ->> 'from' <> 'reefer');

-- an Admin saves: seaway BL ticked, one rate changed, a charge of his own
insert into t_ select 'rf', jsonb_agg(case r ->> 'key' when 'seaway' then r || '{"on":true}' when 'toll' then r || '{"amount":650}' else r end order by n) || '[{"key":"x1","name":"  Empty   lift on ","per":"container","type_id":null,"currency":"INR","amount":900,"on":true}]' from jsonb_array_elements(pg_temp.get('TEST-RF') -> 'rows') with ordinality z(r, n);
select pg_temp.eq('version 1', booking_locals_save(pg_temp.id('TEST-RF'), (select v from t_ where n = 'rf'), 0), 1);
select pg_temp.yes('saved, by whom', (pg_temp.get('TEST-RF') ->> 'saved')::boolean and pg_temp.get('TEST-RF') ->> 'by' is not null), pg_temp.eq('name made tidy', pg_temp.row_(pg_temp.get('TEST-RF'), 'x1') ->> 'name', 'Empty lift on');
select pg_temp.eq('the invoice follows', (select sum((l ->> 'qty')::numeric * (l ->> 'rate')::numeric) from jsonb_array_elements(pg_temp.fill('TEST-RF') -> 'lines') l where l ->> 'currency' = 'INR'), (57270 + 50 + 5500 + 900)::numeric);
select pg_temp.no(format('select booking_locals_save(%L, %L, 0)', pg_temp.id('TEST-RF'), (select v from t_ where n = 'rf')), 'while you were typing');
select pg_temp.yes('another booking is as it was', not (pg_temp.get('TEST-GP') ->> 'saved')::boolean);
-- never twice on one invoice, nor a second time on the next
select pg_temp.eq('what is on the invoice already is not added', jsonb_array_length(pg_temp.fill('TEST-RF', pg_temp.fill('TEST-RF') -> 'lines') -> 'lines'), 0);
select pg_temp.back(); select pg_temp.inv('L1', 'kinetic', pg_temp.id('TEST-RF'), null, 49150);
insert into invoice_lines (invoice_id, line_no, particulars, qty, uom, rate, currency, ex_rate, taxable_amount, tenant_id) select pg_temp.id('L1'), 7, 'Local THC', 1, '40RF', 48500, 'INR', 1, 48500, pg_temp.co('kinetic');
select pg_temp.be('sid');
select pg_temp.yes('THC billed once', not exists (select 1 from jsonb_array_elements(pg_temp.fill('TEST-RF') -> 'lines') l where l ->> 'name' = 'Local THC') and (pg_temp.fill('TEST-RF') -> 'notes')::text like '%Local THC is already on%');
-- what is not a local charge, or not an amount
select pg_temp.no(format('select booking_locals_save(%L, ''[{"name":"Ocean freight","per":"container","currency":"USD","amount":500,"on":true}]'', 1)', pg_temp.id('TEST-RF')), 'not a local charge');
select pg_temp.no(format('select booking_locals_save(%L, ''[{"name":"THC","per":"container","currency":"INR","amount":-5,"on":true}]'', 1)', pg_temp.id('TEST-RF')), 'not an amount');
select pg_temp.no(format('select booking_locals_save(%L, ''[{"name":"THC","per":"bl","currency":"INR","amount":5,"on":true},{"name":"thc","per":"bl","currency":"INR","amount":6,"on":true}]'', 1)', pg_temp.id('TEST-RF')), 'twice');
select pg_temp.no(format('select booking_locals_save(%L, ''[]'', 1)', pg_temp.id('TEST-RF')), 'no charge');

-- staff who make invoices: the ticks only, whatever the browser sends
select pg_temp.be('chi');
select pg_temp.yes('sees, ticks, sets no rate', not (pg_temp.get('TEST-RF') ->> 'can_rates')::boolean);
do $$ declare j jsonb := pg_temp.get('TEST-RF'); begin
  if (j ->> 'can_tick')::boolean then
    perform booking_locals_save(pg_temp.id('TEST-RF'), (select jsonb_agg(r || '{"amount":1,"name":"changed"}' || case when r ->> 'key' = 'seaway' then '{"on":false}' else '{}' end::jsonb order by n) from jsonb_array_elements(j -> 'rows') with ordinality z(r, n)) || '[{"key":"zz","name":"Extra","per":"bl","currency":"INR","amount":9,"on":true}]', 1);
    perform pg_temp.eq('the rate stays', pg_temp.row_(pg_temp.get('TEST-RF'), 'thc') ->> 'amount', '48500'); perform pg_temp.eq('the tick went', pg_temp.row_(pg_temp.get('TEST-RF'), 'seaway') ->> 'on', 'false');
    perform pg_temp.yes('no charge added', pg_temp.row_(pg_temp.get('TEST-RF'), 'zz') is null);
    perform pg_temp.no(format('select booking_locals_save(%L, ''[{"name":"THC","per":"bl","currency":"INR","amount":5,"on":true}]'', 0)', pg_temp.id('TEST-GP')), 'Admin puts the rates in');
  else raise exception 'FAIL this person should make invoices'; end if; end $$;

-- the check of an invoice's lines goes by the list
select pg_temp.be('sid');
create function pg_temp.chk(nm text, rate numeric, u text default '40RF') returns jsonb language sql as $$ select lc_check_lines(null::uuid, pg_temp.id('TEST-RF'), pg_temp.id('party'), null::uuid, jsonb_build_array(jsonb_build_object('i', 1, 'name', nm, 'uom', u, 'qty', 1, 'rate', rate, 'currency', 'INR', 'ex', 1))) #> '{rows,0}' $$;
select pg_temp.eq('less than saved', pg_temp.chk('Toll charges', 600) ->> 'diff', '-50'), pg_temp.yes('and says whose', (pg_temp.chk('Toll charges', 600) ->> 'saved')::boolean);
select pg_temp.yes('the same rate is silent', pg_temp.chk('Toll charges', 650) -> 'diff' is null), pg_temp.eq('a charge not in the list', pg_temp.chk('Fumigation', 650) ->> 'none', 'Not in the saved locals of this booking');
select pg_temp.eq('late BL of 10 days, not of 7', pg_temp.chk('Late or re-release BL, 8 to 10 days', 12000, 'BL') ->> 'agreed', '12000');

-- RKS, other companies, people with no right, closed bookings
select pg_temp.be('sid', 'rks'); select pg_temp.no(format('select booking_locals_get(%L)', pg_temp.id('TEST-RF')), 'cannot open');
select pg_temp.be('sid'); select pg_temp.no(format('select booking_locals_get(%L)', gen_random_uuid()), 'does not exist');
select pg_temp.back(); set local session_replication_role = replica; insert into booking_milestones (tenant_id, booking_id, key, completed_at) values (pg_temp.co('kinetic'), pg_temp.id('TEST-IM'), 'lc_close', now()); set local session_replication_role = origin; select pg_temp.be('sid');
select pg_temp.no(format('select booking_locals_save(%L, ''[{"name":"THC","per":"bl","currency":"INR","amount":5,"on":true}]'', 0)', pg_temp.id('TEST-IM')), 'is closed');
select pg_temp.back();
select pg_temp.yes('no way round the functions', not has_table_privilege('authenticated', 'booking_locals', 'select') and not has_table_privilege('authenticated', 'booking_locals', 'insert') and not has_function_privilege('anon', 'booking_locals_get(uuid)', 'execute') and not has_function_privilege('authenticated', '_bk_locals(uuid,uuid,timestamptz)', 'execute'));
select pg_temp.eq('every save is kept', (select count(*)::int from booking_locals where booking_id = pg_temp.id('TEST-RF')), 2);
rollback;
