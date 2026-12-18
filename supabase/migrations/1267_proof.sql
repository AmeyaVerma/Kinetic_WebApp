-- 1267 proof (one block, everything rolled back at the end). Applies 1267 inside the block, then calls both functions as
-- the Kinetic test logins (Kinetic runs the same RKS rules and the same editor). Party rows made here are rolled back with everything else.
-- Expected: Admin adds a party with a GSTIN (state, PAN, India filled); no GSTIN / bad GSTIN / clashing state / same name
-- refused; Fedrex refused; Admin fills a blank GSTIN and state; a filled GSTIN is never replaced; a clashing state is refused;
-- a staff login without the ticks is refused; finance staff with invoice ticks may fill.
do $proof$
declare res text[] := '{}'; v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; v_id uuid; v_id2 uuid; v_txt text;
begin
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who
select 'K_ADMIN', p.id from public.profiles p where p.email = 'test-admin@kinetic-test.example' union all
select 'K_FINANCE', p.id from public.profiles p where p.email = 'test-finance@kinetic-test.example' union all
select 'K_HR', p.id from public.profiles p where p.email = 'test-hr@kinetic-test.example' union all
select 'F_ADMIN', p.id from public.profiles p where p.email = 'fx-admin@fedrex-test.example';
grant select on _who to authenticated;
create function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare o text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into o; o := 'allowed: ' || coalesce(o, ''); exception when others then o := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return o;
end $f$;

-- apply 1267 inside the block (pasted by the runner from 1267_invoice_bill_to_party_add_and_fill.sql)
-- @@1267@@

res := res || ('add, Admin, GSTIN 24: ' || pg_temp.try_as('K_ADMIN', $q$select public.invoice_party_add('PROOF 1267 Gujarat Traders', '24AAACP1267Q1Z5', null)::text$q$));
res := res || ('add, no GSTIN: ' || pg_temp.try_as('K_ADMIN', $q$select public.invoice_party_add('PROOF 1267 No Gst', '', null)::text$q$));
res := res || ('add, bad GSTIN: ' || pg_temp.try_as('K_ADMIN', $q$select public.invoice_party_add('PROOF 1267 Bad Gst', '27ABC', null)::text$q$));
res := res || ('add, state clash: ' || pg_temp.try_as('K_ADMIN', $q$select public.invoice_party_add('PROOF 1267 Clash', '27AAACP1268Q1Z5', 'Gujarat')::text$q$));
res := res || ('add, same name again: ' || pg_temp.try_as('K_ADMIN', $q$select public.invoice_party_add('proof 1267 gujarat traders', '27AAACP1269Q1Z5', null)::text$q$));
res := res || ('add, same GSTIN again: ' || pg_temp.try_as('K_ADMIN', $q$select public.invoice_party_add('PROOF 1267 Other Name', '24AAACP1267Q1Z5', null)::text$q$));
res := res || ('add, Fedrex Admin: ' || pg_temp.try_as('F_ADMIN', $q$select public.invoice_party_add('PROOF 1267 Fedrex', '27AAACP1270Q1Z5', null)::text$q$));
res := res || ('add, test HR staff (no ticks): ' || pg_temp.try_as('K_HR', $q$select public.invoice_party_add('PROOF 1267 Staff', '27AAACP1271Q1Z5', null)::text$q$));

-- a blank party to fill (made directly, rolled back)
insert into public.parties (tenant_id, legal_name, display_name, roles) values (v_k, 'PROOF 1267 Blank', 'PROOF 1267 Blank', array['Customer']) returning id into v_id;
res := res || ('fill, state only: ' || pg_temp.try_as('K_ADMIN', format($q$select public.invoice_party_fill_tax(%L, null, 'maharashtra')::text$q$, v_id)));
res := res || ('fill, GSTIN of another state now: ' || pg_temp.try_as('K_ADMIN', format($q$select public.invoice_party_fill_tax(%L, '24AAACP1272Q1Z5', null)::text$q$, v_id)));
res := res || ('fill, GSTIN of the same state: ' || pg_temp.try_as('K_ADMIN', format($q$select public.invoice_party_fill_tax(%L, '27AAACP1272Q1Z5', null)::text$q$, v_id)));
res := res || ('fill, replace a filled GSTIN: ' || pg_temp.try_as('K_ADMIN', format($q$select public.invoice_party_fill_tax(%L, '27AAACP1273Q1Z5', null)::text$q$, v_id)));
res := res || ('fill, test HR staff (no ticks): ' || pg_temp.try_as('K_HR', format($q$select public.invoice_party_fill_tax(%L, '27AAACP1272Q1Z5', null)::text$q$, v_id)));
insert into public.parties (tenant_id, legal_name, display_name, roles) values (v_k, 'PROOF 1267 Blank 2', 'PROOF 1267 Blank 2', array['Customer']) returning id into v_id2;
res := res || ('fill, finance staff (invoice ticks): ' || pg_temp.try_as('K_FINANCE', format($q$select public.invoice_party_fill_tax(%L, '29AAACP1274Q1Z5', 'Karnataka')::text$q$, v_id2)));
res := res || ('add, finance staff: ' || pg_temp.try_as('K_FINANCE', $q$select public.invoice_party_add('PROOF 1267 Fin', '27AAACP1275Q1Z5', null)::text$q$));
select concat_ws(' | ', gstin, pan, state, country, party_type) into v_txt from public.parties where id = v_id;
res := res || ('party now: ' || v_txt);

raise exception E'1267 proof (rolled back):\n%', array_to_string(res, E'\n');
end $proof$;
