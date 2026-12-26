-- Local charges (3600 to 3602) on a throwaway copy: rights, the rate finder, history, filling a proforma, the check. Everything rolls back.
--   psql -h /var/run/postgresql -d <copy> -v ON_ERROR_STOP=1 -f tests/local-charges/db.sql
\set QUIET on
begin;
create function pg_temp.act(p_who uuid, p_ten uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); -- the database owner sets the company, not the person before
  update public.profiles set active_tenant_id = p_ten where id = p_who;
  perform set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.eq(p_what text, a text, b text) returns void language plpgsql as $$ begin
  if a is distinct from b then raise exception 'FAILED %: got %, expected %', p_what, a, b; end if; raise notice 'ok   %', p_what; end $$;
create function pg_temp.no(p_what text, p_sql text, p_like text) returns void language plpgsql as $$ begin
  begin execute p_sql; exception when others then
    if sqlerrm ilike p_like then raise notice 'ok   % (refused: %)', p_what, left(sqlerrm, 70); return; end if;
    raise exception 'FAILED %: refused with "%"', p_what, sqlerrm; end;
  raise exception 'FAILED %: was allowed', p_what; end $$;
-- qty x rate of every line, by name; and the total in INR
create function pg_temp.txt(j jsonb) returns text language sql as $$ select string_agg((z ->> 'name') || ' ' || (z ->> 'uom') || ' ' || (z ->> 'qty')::float || 'x' || (z ->> 'rate')::float || case when (z ->> 'own')::boolean then ' own' else '' end, '; ' order by o) from jsonb_array_elements(j -> 'lines') with ordinality e(z, o) $$;
create function pg_temp.sum(j jsonb) returns text language sql as $$ select coalesce(sum((z ->> 'qty')::numeric * (z ->> 'rate')::numeric * (z ->> 'ex_rate')::numeric), 0)::float::text from jsonb_array_elements(j -> 'lines') z $$;
grant execute on all functions in schema pg_temp to authenticated;

do $t$
declare
  rks constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; kin constant uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  sid constant uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; cap constant uuid := '2aee237f-6dc4-4a4a-8fc6-4d77839cd579'; see constant uuid := '75e73303-a118-4169-a636-e74549d5e03e'; ame constant uuid := '03fa248f-d9df-4be8-b43b-8e43d22c40e2';
  sud constant uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; chi constant uuid := '0137b53c-1264-43df-82ca-938a564fc977'; dha constant uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
  t uuid; w uuid; j jsonb; k jsonb; nsa uuid; rnsa uuid; soh uuid; g20 uuid; h40 uuid; r40 uuid; rg20 uuid; bk record; ff record; v_party uuid; v_inv uuid; v_id uuid; v_stamp text; r record; v_before jsonb; it uuid[]; v_txt text; v_t0 timestamptz;
begin
  -- 1. rights: the four admins and the three staff, in both companies
  foreach t in array array[rks, kin] loop
    foreach w in array array[sid, cap, see, ame] loop
      perform pg_temp.act(w, t); perform public.lc_ports_list(); perform public.lc_ports_add_used(); end loop;
    foreach w in array array[sud, chi, dha] loop
      perform pg_temp.act(w, t);
      perform pg_temp.no('staff cannot open the page', 'select public.lc_ports_list()', 'You cannot open%');
      perform pg_temp.no('staff cannot open a customer', format('select public.lc_customer(%L)', gen_random_uuid()), 'You cannot open%');
      perform pg_temp.no('staff cannot save', 'select public.lc_save(''{}'')', 'Only an Admin%');
      perform pg_temp.no('staff cannot save by Excel', 'select public.lc_save_many(''[]'')', 'Only an Admin%');
      perform pg_temp.no('no direct read', 'select * from public.lc_rates', 'permission denied%');
      perform pg_temp.no('the inside finder is closed', 'select * from public._lc_resolve(null,null,null,null,null,null)', 'permission denied%');
    end loop;
  end loop;
  -- the named right opens the page, not the saving
  perform set_config('role', 'postgres', true);
  insert into public.access_grants (tenant_id, user_id, key) values (rks, sud, 'local_charges.page.view');
  perform pg_temp.act(sud, rks); perform public.lc_ports_list(); raise notice 'ok   the named right opens the page';
  perform pg_temp.no('the named right does not save', 'select public.lc_save(''{}'')', 'Only an Admin%');
  perform set_config('role', 'postgres', true); delete from public.access_grants where key = 'local_charges.page.view';
  select m.user_id, m.tenant_id into w, t from public.memberships m join public.profiles p on p.id = m.user_id and p.status = 'Active' where m.tenant_id not in (rks, kin) order by m.role = 'admin' desc limit 1;
  if w is not null then perform pg_temp.act(w, t);
  perform pg_temp.no('another company is refused', 'select public.lc_ports_list()', 'You cannot open%'); end if;

  -- 2. Kinetic standard rates at Nhava Sheva, export (the figures of the mockup)
  perform set_config('role', 'postgres', true);
  select id into nsa from public.sea_ports where tenant_id = kin and code = 'INNSA'; select id into soh from public.sea_ports where tenant_id = kin and code = 'OMSOH'; select id into rnsa from public.sea_ports where tenant_id = rks and code = 'INNSA';
  select id into g20 from public.container_types where tenant_id = kin and name = '20GP'; select id into h40 from public.container_types where tenant_id = kin and name = '40HC'; select id into r40 from public.container_types where tenant_id = kin and name = '40RF'; select id into rg20 from public.container_types where tenant_id = rks and name = '20GP';
  perform pg_temp.eq('types: 40REF, 20 ft dry, 22G1, 40HQ', (select string_agg(c.name, ',' order by o) from unnest(array['40REF', '20 ft dry', '22G1', '40HQ']) with ordinality x(n, o) join public.container_types c on c.id = public._lc_type(kin, n)), '40RF,20GP,20GP,40HC');
  perform pg_temp.eq('type 20HD is not guessed', public._lc_type(kin, '20HD')::text, null);
  perform pg_temp.eq('ports: capitals, brackets, code, longer text', (select count(*)::text from unnest(array['NHAVA SHEVA', 'innsa', 'Jawaharlal Nehru (Nhava Sheva)']) n where public._lc_port(kin, n) = nsa), '3');
  perform pg_temp.eq('port MUNDRA PORT SEZ', (select code from public.sea_ports where id = public._lc_port(kin, 'MUNDRA PORT SEZ')), 'INMUN');
  perform pg_temp.eq('port not in the master stays empty', public._lc_port(kin, 'BANDAR ABBAS')::text, null);

  perform pg_temp.act(sid, kin); j := public.lc_sheet(nsa, 'Export', null, null); v_stamp := j ->> 'stamp';
  k := public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2025-04-01', 'stamp', v_stamp, 'rows', jsonb_build_array(
    jsonb_build_object('name', 'Terminal handling (THC)', 'per', 'container', 'amounts', jsonb_build_object(g20, 9500, h40, 14200, r40, 18600)),
    jsonb_build_object('name', 'BL fee', 'per', 'bl', 'amount', 3500),
    jsonb_build_object('name', 'Seal charge', 'per', 'container', 'amounts', jsonb_build_object(g20, 450, h40, 450, r40, 450)),
    jsonb_build_object('name', 'Survey', 'per', 'container', 'currency', 'USD', 'amounts', jsonb_build_object(g20, 10)))));
  perform pg_temp.eq('4 rows saved', k ->> 'saved', '4');
  perform pg_temp.no('two people at once: the second is told', format('select public.lc_save(%L)', jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2025-04-01', 'stamp', v_stamp, 'rows', '[]'::jsonb)), 'These rates were saved by Siddharth%');
  perform pg_temp.act(cap, kin); perform pg_temp.eq('editing mark: free', public.lc_editing_mark(nsa, 'Export'), null);
  perform pg_temp.act(see, kin); perform pg_temp.eq('editing mark: Capt. has it open', (public.lc_editing_mark(nsa, 'Export') is not null)::text, 'true');
  perform pg_temp.act(cap, kin); perform public.lc_editing_mark(nsa, 'Export', null, true);
  perform pg_temp.no('freight is not a local charge', format('select public.lc_save(%L)', jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2026-01-01', 'rows', '[{"name":"Ocean freight","per":"bl","amount":1}]'::jsonb)), '%is freight%');
  perform pg_temp.no('0 is not a standard rate', format('select public.lc_save(%L)', jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2026-01-01', 'rows', '[{"name":"X fee","per":"bl","amount":0}]'::jsonb)), '%0 is not a rate%');
  perform pg_temp.no('below zero', format('select public.lc_save(%L)', jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2026-01-01', 'rows', '[{"name":"X fee","per":"bl","amount":-5}]'::jsonb)), '%below zero%');
  perform pg_temp.no('currency not switched on', format('select public.lc_save(%L)', jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2026-01-01', 'rows', '[{"name":"X fee","per":"bl","amount":5,"currency":"AED"}]'::jsonb)), '%not switched on%');
  perform pg_temp.no('a port of the other company', format('select public.lc_sheet(%L, ''Export'')', rnsa), '%not in the sea port master%');

  -- 3. a new date keeps the old rate for older bookings; the same date twice keeps the first row as replaced
  perform set_config('role', 'postgres', true); select id into v_id from public.lc_charges where tenant_id = kin and name like 'Terminal%'; perform pg_temp.act(cap, kin);
  perform public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2026-06-01', 'rows', jsonb_build_array(jsonb_build_object('charge_id', v_id, 'per', 'container', 'amounts', jsonb_build_object(g20, 9999)))));
  perform public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2026-06-01', 'rows', jsonb_build_array(jsonb_build_object('charge_id', v_id, 'per', 'container', 'amounts', jsonb_build_object(g20, 10000, h40, 15000, r40, 19000)))));
  k := public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2026-08-01', 'rows', jsonb_build_array(jsonb_build_object('charge_id', v_id, 'per', 'container', 'amounts', jsonb_build_object(g20, 10000, h40, 15000, r40, 19000)))));
  perform pg_temp.eq('the same rate again writes nothing', k ->> 'saved', '0');
  perform pg_temp.eq('history keeps all three with the name', (select count(*) || '/' || count(*) filter (where (z ->> 'replaced')::boolean) || '/' || count(distinct z ->> 'by') from jsonb_array_elements(public.lc_history(nsa, 'Export')) z where z ->> 'name' like 'Terminal%'), '3/1/2');
  perform pg_temp.eq('31 May: old rate', (select z -> 'amounts' ->> g20::text from jsonb_array_elements(public.lc_sheet(nsa, 'Export', '2026-05-31') -> 'rows') z where z ->> 'name' like 'Terminal%')::float::text, '9500');
  perform pg_temp.eq('1 June: new rate', (select z -> 'amounts' ->> g20::text from jsonb_array_elements(public.lc_sheet(nsa, 'Export', '2026-06-01') -> 'rows') z where z ->> 'name' like 'Terminal%')::float::text, '10000');
  perform pg_temp.eq('BL fee still runs from 2025', (select z ->> 'amount' from jsonb_array_elements(public.lc_sheet(nsa, 'Export', '2026-06-01') -> 'rows') z where z ->> 'name' = 'BL fee')::float::text, '3500');
  perform set_config('role', 'postgres', true);
  perform pg_temp.no('a rate cannot be deleted', 'delete from public.lc_rates', 'Local charge rates are kept%');
  perform pg_temp.no('a rate cannot be rewritten', 'update public.lc_rates set amount = 1 where amount is not null', 'A saved rate is not changed%');

  -- 4. filling, by hand. NVOCC export with its containers typed: 4 x 20GP, 1 BL, sailed 20/05/2026
  select b.id, b.booking_party_id::uuid party into bk from public.bookings b where b.tenant_id = kin and b.booking_ref = 'KLNVO2627000007';
  perform pg_temp.act(sud, kin); j := public.lc_for_invoice(null, bk.id, bk.party, '2026-12-24');
  -- 4 x 9,500 + 1 x 3,500 + 4 x 450 + 4 x USD 10 x 95.59 = 38,000 + 3,500 + 1,800 + 3,823.60
  perform pg_temp.eq('A  4x20GP, 1 BL, sailed before the new rate', pg_temp.txt(j), 'Terminal handling (THC) 20GP 4x9500; BL fee BL 1x3500; Seal charge 20GP 4x450; Survey 20GP 4x10');
  perform pg_temp.eq('A  total', pg_temp.sum(j), '47123.6');
  perform pg_temp.eq('A  day', (j ->> 'day') || ' ' || (j ->> 'day_kind'), '2026-05-20 sailing');
  perform pg_temp.eq('A  said: not linked to an item', (select count(*)::text from jsonb_array_elements_text(j -> 'notes') n where n like 'Not linked%'), '1');
  -- sailed 25/07/2026: the June rate, 1 x 10,000 + 3,500 + 450 + 955.90
  select b.id, b.booking_party_id::uuid party into ff from public.bookings b where b.tenant_id = kin and b.booking_ref = 'KLNVO2627000027';
  j := public.lc_for_invoice(null, ff.id, ff.party, '2026-12-24'); perform pg_temp.eq('B  1x20GP, sailed after the new rate', pg_temp.sum(j), '14905.9');
  -- the customer's own rate for A only: THC 20GP 8,800, BL fee free; until 31/12/2026
  perform pg_temp.act(sid, kin);
  perform public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'party_id', bk.party, 'valid_from', '2026-05-01', 'valid_to', '2026-05-31', 'rows', jsonb_build_array(
    jsonb_build_object('charge_id', v_id, 'per', 'container', 'amounts', jsonb_build_object(g20, 8800)))));
  j := public.lc_sheet(nsa, 'Export', '2026-05-22', bk.party);
  perform pg_temp.eq('own 20GP, standard 40HC beside it', (select (z -> 'amounts' ->> g20::text)::float || '/' || (z -> 'amounts' ->> h40::text)::float || '/' || (z -> 'std_amounts' ->> g20::text)::float || '/' || jsonb_array_length(z -> 'own_types') from jsonb_array_elements(j -> 'rows') z where z ->> 'charge_id' = v_id::text), '8800/14200/9500/1');
  perform pg_temp.eq('after his end date the standard one comes back', (select (z -> 'amounts' ->> g20::text)::float::text from jsonb_array_elements(public.lc_sheet(nsa, 'Export', '2026-06-01', bk.party) -> 'rows') z where z ->> 'charge_id' = v_id::text), '10000');
  perform pg_temp.eq('listed as a customer with own rates', (select z ->> 'charges' from jsonb_array_elements(public.lc_sheet(nsa, 'Export', '2026-05-22') -> 'customers') z), 'Terminal handling (THC)');
  perform pg_temp.act(sud, kin); j := public.lc_for_invoice(null, bk.id, bk.party, '2026-12-24');
  -- 4 x 8,800 + 3,500 + 1,800 + 3,823.60
  perform pg_temp.eq('C  own rate used', pg_temp.sum(j), '44323.6');
  -- the lines already on the invoice are not filled again: THC 2 of 4 there, BL fee there
  j := public.lc_for_invoice(null, bk.id, bk.party, '2026-12-24', null, '[{"name":"THC","uom":"20GP","qty":2,"rate":8800,"currency":"INR"},{"name":"BL FEES","uom":"NOS","qty":1,"rate":3500,"currency":"INR"}]');
  perform pg_temp.eq('D  what is on the invoice already is left out', pg_temp.txt(j), 'Terminal handling (THC) 20GP 2x8800 own; Seal charge 20GP 4x450; Survey 20GP 4x10');
  -- a real booking whose tax invoice already has THC, BL fees and seal: only the survey is left
  j := public.lc_for_invoice(null, (select b.id from public.bookings b where b.booking_ref = 'KLNVO2627000005'), null, '2026-12-24');
  perform pg_temp.eq('N  an earlier invoice already has the rest', pg_temp.txt(j) || ' / ' || (select count(*) from jsonb_array_elements_text(j -> 'notes') n where n ~ 'already on'), 'Survey 20GP 5x10 / 3');
  -- an export from Sohar with no rates, and an unknown container type
  select b.id into v_id from public.bookings b where b.tenant_id = kin and b.booking_ref = 'KLNVO2627000064'; j := public.lc_for_invoice(null, v_id, null);
  perform pg_temp.eq('E  no rate is said, never 0', jsonb_array_length(j -> 'lines') || ' ' || (j -> 'notes' ->> 0), '0 No local charge set for Sohar, export yet. Type the charges by hand.');
  perform pg_temp.act(sid, kin); perform public.lc_save(jsonb_build_object('port_id', soh, 'direction', 'Export', 'valid_from', '2026-01-01', 'rows', jsonb_build_array(jsonb_build_object('name', 'BL fee', 'per', 'bl', 'amount', 40, 'currency', 'USD'), jsonb_build_object('name', 'THC', 'per', 'container', 'amounts', jsonb_build_object(g20, 5000)))));
  perform pg_temp.eq('THC typed at another port is the same charge', (select z ->> 'name' from jsonb_array_elements(public.lc_sheet(soh, 'Export') -> 'rows') z where z ->> 'per' = 'container'), 'Terminal handling (THC)');
  perform pg_temp.act(sud, kin); j := public.lc_for_invoice(null, v_id, null, '2026-12-24');
  -- 3 House BLs x USD 40 x 95.59 = 11,470.80; no rate for the 3 x 40RF
  perform pg_temp.eq('F  3 x 40RF (written 40REF), 3 BLs, USD', pg_temp.sum(j) || ' ' || (j -> 'notes' ->> 0), '11470.8 Terminal handling (THC): no rate for 40RF at Sohar. Not filled.');

  -- 5. RKS import, items from the list
  perform pg_temp.act(sid, rks); 
  perform pg_temp.no('RKS: the charge must be in the Invoice items list', format('select public.lc_save(%L)', jsonb_build_object('port_id', rnsa, 'direction', 'Import', 'valid_from', '2026-01-01', 'rows', '[{"name":"My own charge","per":"bl","amount":10}]'::jsonb)), '%not in the Invoice items list%');
  perform public.lc_save(jsonb_build_object('port_id', rnsa, 'direction', 'Import', 'valid_from', '2026-01-01', 'rows', jsonb_build_array(
    jsonb_build_object('name', 'TERMINAL HANDLING CHARGES', 'per', 'container', 'amounts', jsonb_build_object(rg20, 11000)), jsonb_build_object('name', 'Toll charges', 'per', 'container', 'amounts', jsonb_build_object(rg20, 600)),
    jsonb_build_object('name', 'BL fees', 'per', 'bl', 'amount', 3500), jsonb_build_object('name', 'MUC Charges', 'per', 'container', 'amounts', jsonb_build_object(rg20, 175)))));
  perform set_config('role', 'postgres', true); select s.id, s.booking_party_id party into ff from public.ff_shipments s where s.tenant_id = rks and s.ref = 'RKSF2627000062';
  foreach w in array array[sud] loop perform pg_temp.act(w, rks); j := public.lc_for_invoice(ff.id, null, ff.party); end loop;
  -- 10 x 11,000 + 10 x 600 + 3,500 + 10 x 175 = 121,250
  perform pg_temp.eq('G  RKS import 10x20GP', pg_temp.sum(j) || ' ' || (j ->> 'day_kind'), '121250 arrival');
  perform pg_temp.eq('G  every line has its item and SAC', (select count(*) filter (where z ->> 'item_id' is not null and z ->> 'sac' is not null)::text from jsonb_array_elements(j -> 'lines') z), '4');
  select i.party_id into v_party from public.invoices i where i.tenant_id = rks and i.erp_ref = 'RKS2627064';
  perform set_config('role', 'postgres', true); insert into public.kyc_overrides (tenant_id, party_id, reason, granted_by, granted_by_name, expires_at) select rks, v_party, 'Test of the local charges', p.id, 'Sample', now() + interval '30 days' from public.profiles p where p.id = sid; perform pg_temp.act(sud, rks); -- KYC is not what is tested here
  -- save a proforma with 4 of the 10 boxes' THC, then fill the next one
  v_inv := public.save_invoice(jsonb_build_object('doc_type', 'sales', 'bill_type', 'local', 'ff_shipment_id', ff.id, 'party_id', v_party, 'currency', 'INR', 'invoice_date', '2026-12-26', 'lines', (select jsonb_agg(z || jsonb_build_object('particulars', z ->> 'name', 'gst_rate', 18, 'rate_source', 'local', 'qty', case when z ->> 'name' ilike 'terminal%' then 4 else (z ->> 'qty')::numeric end)) from jsonb_array_elements(j -> 'lines') z)));
  -- 4 x 11,000 + 6,000 + 3,500 + 1,750 = 55,250; with 18% GST 65,195
  perform pg_temp.eq('H  the saved proforma', (select subtotal::float || '/' || total_inr::float from public.invoices where id = v_inv), '55250/65195');
  j := public.lc_for_invoice(ff.id, null, ff.party);
  perform pg_temp.eq('H  the next invoice bills only the 6 boxes left', pg_temp.txt(j), 'TERMINAL HANDLING CHARGES 20GP 6x11000');
  perform pg_temp.eq('H  and says so', (select count(*)::text from jsonb_array_elements_text(j -> 'notes') n where n ~ 'already on PF'), '4');
  -- an old invoice that billed the locals as one amount
  perform set_config('role', 'postgres', true); select s.id, s.booking_party_id party into bk from public.ff_shipments s where s.tenant_id = rks and s.ref = 'RKSF2627000009';
  perform pg_temp.act(sud, rks); j := public.lc_for_invoice(bk.id, null, bk.party);
  perform pg_temp.eq('I  one lump sum already billed: nothing filled', jsonb_array_length(j -> 'lines') || ' ' || ((j -> 'notes' ->> 0) like '%already bills the local charges%')::text, '0 true');

  -- (one transaction has one clock for invoices: put the rates an hour back)
  perform set_config('role', 'postgres', true); alter table public.lc_rates disable trigger lc_rates_keep; update public.lc_rates set created_at = created_at - interval '1 hour'; alter table public.lc_rates enable trigger lc_rates_keep; perform pg_temp.act(sud, rks);
  -- 6. the check while typing: 8,000 under, 12,000 over, 50 paise is nothing
  k := public.lc_check_lines(ff.id, null, ff.party, null, '[{"i":0,"name":"TERMINAL HANDLING CHARGES","uom":"20GP","qty":10,"rate":10900,"currency":"INR","ex":1},{"i":1,"name":"Toll charges","uom":"20GP","qty":10,"rate":600.5,"currency":"INR"},{"i":2,"name":"BL fees","uom":"BL","qty":1,"rate":3100,"currency":"INR"},{"i":3,"name":"ENDORSEMENT","uom":"NOS","qty":1,"rate":3500,"currency":"INR"},{"i":4,"name":"OCEAN FREIGHT","uom":"20GP","qty":10,"rate":1,"currency":"USD"}]');
  perform pg_temp.eq('J  2 differ, 10 x 100 + 400 less than agreed', (k ->> 'differ') || '/' || (k ->> 'less')::float || '/' || (k ->> 'under'), '2/1400/true');
  perform pg_temp.eq('J  no charge set is said', (select z ->> 'none' from jsonb_array_elements(k -> 'rows') z where z ->> 'i' = '3'), 'No local charge set for this port');
  perform pg_temp.eq('J  freight is not looked at', (select count(*)::text from jsonb_array_elements(k -> 'rows') z where z ->> 'i' = '4'), '0');
  -- the last time: a customer with a paid local invoice
  perform set_config('role', 'postgres', true);
  select i.party_id, i.ff_shipment_id ff, l.particulars nm, l.rate, i.erp_ref no into r from public.invoices i join public.invoice_lines l on l.invoice_id = i.id where i.tenant_id = rks and i.erp_ref = 'RKS2627064' and l.particulars ilike 'terminal%';
  perform pg_temp.act(sud, rks); v_t0 := clock_timestamp();
  k := public.lc_check_lines(ff.id, null, r.party_id, null, jsonb_build_array(jsonb_build_object('i', 0, 'name', 'TERMINAL HANDLING CHARGES', 'uom', '20GP', 'qty', 10, 'rate', 11000, 'currency', 'INR')));
  raise notice 'last time: % in % ms', k -> 'rows' -> 0, round(extract(epoch from clock_timestamp() - v_t0) * 1000);
  perform pg_temp.eq('K  last time 10,103', (k -> 'rows' -> 0 ->> 'last')::float || '/' || (k -> 'rows' -> 0 ->> 'last_diff')::float, '10103/897');
  -- 7. the approval check and the reason
  perform set_config('role', 'postgres', true);
  perform pg_temp.act(sud, rks); k := public.invoice_check(v_inv);
  perform pg_temp.eq('L  all agreed: Local charges match', (k -> 'ok' ? 'Local charges')::text, 'true');
  v_id := public.save_invoice(jsonb_build_object('doc_type', 'sales', 'bill_type', 'additional_local', 'ff_shipment_id', ff.id, 'party_id', v_party, 'currency', 'INR', 'invoice_date', '2026-12-26', 'lines', '[{"particulars":"TERMINAL HANDLING CHARGES","qty":6,"uom":"20GP","rate":10000,"gst_rate":18}]'::jsonb));
  k := public.invoice_check(v_id); select string_agg(z ->> 'text', ' | ') into v_txt from jsonb_array_elements(k -> 'faults') z where z ->> 'topic' = 'Local charges';
  perform pg_temp.eq('M  under the rate, no reason yet', replace(v_txt, 'RKS2627062', 'RKS2627064') /* two invoices of the same day and amount */, 'TERMINAL HANDLING CHARGES 20GP: less than the standard local charges: 10,000, agreed 11,000. No reason is written. | TERMINAL HANDLING CHARGES 20GP: last time this customer paid more: 10,103 on RKS2627064, 23/12/2026.');
  perform pg_temp.no('a two letter reason', format('select public.lc_reason_set(%L, ''ok'')', v_id), '%few words%');
  perform public.lc_reason_set(v_id, 'Agreed on the phone for this shipment');
  perform pg_temp.act(cap, rks); k := public.invoice_check(v_id);
  perform pg_temp.eq('M  Capt. sees the reason and who wrote it', (select count(*)::text from jsonb_array_elements(k -> 'faults') z where z ->> 'text' like '%agreed 11,000. Reason: Agreed on the phone%(%'), '1');
  perform set_config('role', 'postgres', true); perform pg_temp.eq('M  the reason is in the history', (select count(*)::text from public.audit_log where record_id = v_id and new_data ? 'reason_under_agreed_rate'), '1');
  -- Dhananjay and Chitra: as they may on invoices today
  foreach w in array array[chi, dha] loop perform pg_temp.act(w, rks);
    begin perform public.lc_check_lines(ff.id, null, ff.party, null, '[]'); raise notice '     % may check lines on RKS', w; exception when insufficient_privilege then raise notice '     % is refused on RKS invoices', w; end; end loop;
  -- 8. review of 26 Dec. The reason cannot change under the approvers' eyes
  perform set_config('role', 'postgres', true); insert into public.rks_invoice_approvals (tenant_id, invoice_id, doc_kind, fingerprint) values (rks, v_id, 'Proforma', 'x');
  perform pg_temp.act(sud, rks); perform pg_temp.no('the reason while it is with the approvers', format('select public.lc_reason_set(%L, ''Another story'')', v_id), '%Take back first%');
  perform public.lc_reason_set(v_id, 'Agreed on the phone for this shipment'); -- the same words are no change
  -- 4 boxes billed as "1 x 35,200": not 3 more on top
  j := public.lc_for_invoice(ff.id, null, null, null, v_inv, '[{"name":"Toll charges","uom":"20GP","qty":1,"rate":5500,"currency":"INR"}]');
  perform pg_temp.eq('P  a lump sum is not topped up', (select count(*)::text from jsonb_array_elements(j -> 'lines') z where z ->> 'name' ilike 'toll%') || (select count(*)::text from jsonb_array_elements_text(j -> 'notes') n where n ~ 'may cover the whole booking'), '01');
  -- an invoice taken back in full is billed again; with only a draft credit note it is not
  perform set_config('role', 'postgres', true); perform set_config('session_replication_role', 'replica', true);
  insert into public.invoices select (jsonb_populate_record(null::public.invoices, to_jsonb(i) || jsonb_build_object('id', gen_random_uuid(), 'invoice_no', 'CN-TEST', 'erp_ref', 'CN-TEST', 'doc_kind', 'Credit Note', 'series', 'CNX', 'against_invoice_id', i.id, 'locked_at', null))).* from public.invoices i where i.id = v_inv returning id into w;
  perform pg_temp.act(sud, rks); j := public.lc_for_invoice(ff.id, null, ff.party, null, v_id); perform pg_temp.eq('Q  draft credit note: only the 6 boxes left', pg_temp.txt(j), 'TERMINAL HANDLING CHARGES 20GP 6x11000');
  perform set_config('role', 'postgres', true); update public.invoices set locked_at = now() where id = w;
  perform pg_temp.act(sud, rks); j := public.lc_for_invoice(ff.id, null, ff.party, null, v_id); perform pg_temp.eq('Q  credited in full: everything again', pg_temp.sum(j), '121250');
  perform set_config('role', 'postgres', true); update public.invoices set cancelled_at = now() where id = w;
  -- a charge per BL is compared with last time whatever the containers were (v_inv as a tax invoice of 20GP, now a line with no type)
  update public.invoices set doc_kind = 'Tax Invoice', status = 'Paid', invoice_date = '2027-01-01', created_at = now() - interval '1 minute' where id = v_inv;
  perform pg_temp.act(sud, rks); k := public.lc_check_lines(ff.id, null, v_party, null, '[{"i":0,"name":"BL fees","uom":"40HC","qty":1,"rate":3000,"currency":"INR"},{"i":1,"name":"TERMINAL HANDLING CHARGES","uom":"40HC","qty":1,"rate":3000,"currency":"INR"}]');
  perform pg_temp.eq('R  BL fee last time 3,500; THC of another type says nothing', (select string_agg((z ->> 'i') || ':' || coalesce(z ->> 'last_diff', '-'), ' ' order by z ->> 'i') from jsonb_array_elements(k -> 'rows') z), '0:-500.00 1:-');
  -- his own INR rate beside a standard one changed to USD: each type says its currency; and until when the sheet stands
  perform set_config('role', 'postgres', true); perform set_config('session_replication_role', 'origin', true);
  select c.id into v_id from public.lc_charges c where c.tenant_id = kin and c.name like 'Terminal%'; select b.booking_party_id::uuid into v_party from public.bookings b where b.booking_ref = 'KLNVO2627000007';
  perform pg_temp.act(sid, kin);
  perform public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'party_id', v_party, 'valid_from', '2027-01-01', 'rows', jsonb_build_array(jsonb_build_object('charge_id', v_id, 'per', 'container', 'amounts', jsonb_build_object(g20, 8800)))));
  perform public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2027-02-01', 'rows', jsonb_build_array(jsonb_build_object('charge_id', v_id, 'per', 'container', 'currency', 'USD', 'amounts', jsonb_build_object(g20, 110, h40, 160)))));
  j := public.lc_sheet(nsa, 'Export', '2027-02-02', v_party);
  perform pg_temp.eq('S  INR 8,800 own beside USD 160', (select (z ->> 'currency') || ' ' || (z -> 'type_cur' ->> g20::text) || (z -> 'amounts' ->> g20::text)::float || ' ' || (z -> 'type_cur' ->> h40::text) || (z -> 'amounts' ->> h40::text)::float from jsonb_array_elements(j -> 'rows') z where z ->> 'charge_id' = v_id::text), 'INR INR8800 USD160');
  perform pg_temp.eq('S  the sheet of 10 January stands until 31 January', (public.lc_sheet(nsa, 'Export', '2027-01-10', v_party) ->> 'until') || coalesce(j ->> 'until', ' then open'), '2027-01-31 then open');
  -- a charge added later goes to the end, and the others are not written again
  k := public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', '2027-02-01', 'rows', jsonb_build_array(jsonb_build_object('name', 'Late fee', 'per', 'bl', 'amount', 100))));
  perform pg_temp.eq('T  a new charge is last', (select z ->> 'name' from jsonb_array_elements(public.lc_sheet(nsa, 'Export', '2027-02-02') -> 'rows') with ordinality e(z, o) order by o desc limit 1), 'Late fee');
  -- two customers merged, both with a rate from the same day: the one that stays keeps his own
  perform set_config('role', 'postgres', true); select p.id into w from public.parties p where p.tenant_id = kin and p.merged_into is null and p.id <> v_party and not coalesce(p.is_test, false) limit 1; perform pg_temp.act(sid, kin);
  perform public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'party_id', w, 'valid_from', '2027-01-01', 'rows', jsonb_build_array(jsonb_build_object('charge_id', v_id, 'per', 'container', 'amounts', jsonb_build_object(g20, 7000)), jsonb_build_object('name', 'BL fee', 'per', 'bl', 'amount', 1000))));
  perform set_config('role', 'postgres', true);
  update public.lc_rates set party_id = v_party where party_id = w; perform pg_temp.act(sid, kin);
  perform pg_temp.eq('U  merged customers', (select string_agg(coalesce(z ->> 'amount', z -> 'amounts' ->> g20::text)::float::text, ' ' order by z ->> 'name') from jsonb_array_elements(public.lc_sheet(nsa, 'Export', '2027-01-10', v_party) -> 'rows') z where (z ->> 'own')::boolean), '1000 8800');
  perform set_config('role', 'postgres', true);
end $t$;
rollback;
