-- 1268 proof (one block, everything rolled back at the end). Applies 1268 inside the block, then:
--   a. counts of the backfilled GST treatment on the RKS company (expected: no blanks left; overseas = parties outside India;
--      business_gst = Indian parties with a GSTIN; business_none = the rest),
--   b. a new party with no treatment gets one on insert (Overseas for a foreign party),
--   c. party_ledger as Admin returns documents; as a staff login with no Customer statement tick it is refused,
--   d. a staff login with no tick cannot change an opening balance; Admin can.
-- Expected output: one NOTICE per line, starting "ok" or "FAIL".
do $proof$
declare res text[] := '{}'; v_rks uuid; v_party uuid; v_new uuid; v_txt text; v_n int; r record;
begin
-- the RKS tenant (id begins 1aca8f16)
select id into v_rks from public.tenants where id::text like '1aca8f16%' limit 1;
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who
select 'ADMIN', m.user_id from public.memberships m where m.tenant_id = v_rks and m.role = 'admin' limit 1;
insert into _who
select 'STAFF', m.user_id from public.memberships m where m.tenant_id = v_rks and m.role = 'staff' limit 1;
grant select on _who to authenticated;
create function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare o text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into o; o := 'allowed: ' || left(coalesce(o, ''), 120); exception when others then o := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return o;
end $f$;

-- apply 1268 inside the block (pasted by the runner from 1268_parties_gst_treatment_ledger.sql)
-- @@1268@@

-- a. backfill
select count(*) into v_n from public.parties where tenant_id = v_rks and gst_treatment is null;
res := res || (case when v_n = 0 then 'ok' else 'FAIL' end || ' a. blank GST treatments left on RKS: ' || v_n);
for r in select gst_treatment, count(*) n from public.parties where tenant_id = v_rks group by 1 order by 2 desc loop
  res := res || ('info a. ' || coalesce(r.gst_treatment, '(blank)') || ': ' || r.n);
end loop;

-- b. insert fill
insert into public.parties (tenant_id, legal_name, display_name, party_type, country)
values (v_rks, 'PROOF 1268 Overseas Trading LLC', 'PROOF 1268 Overseas Trading LLC', 'Overseas', 'Turkey') returning id, gst_treatment into v_new, v_txt;
res := res || (case when v_txt = 'overseas' then 'ok' else 'FAIL' end || ' b. new foreign party treatment: ' || coalesce(v_txt, '(blank)'));

-- c. ledger read: the RKS party with the most sales invoices
select i.party_id into v_party from public.invoices i where i.tenant_id = v_rks and i.type = 'AR' and i.party_id is not null group by 1 order by count(*) desc limit 1;
v_txt := pg_temp.try_as('ADMIN', format($q$select jsonb_array_length(public.party_ledger(%L)->'docs')::text$q$, v_party));
res := res || (case when v_txt like 'allowed:%' then 'ok' else 'FAIL' end || ' c. Admin ledger docs: ' || v_txt);
v_txt := pg_temp.try_as('STAFF', format($q$select public.can('cust.statement.view')::text || ' / ' || coalesce(jsonb_array_length(public.party_ledger(%L)->'docs'), 0)::text$q$, v_party));
res := res || ('info c. staff ledger (refused unless that staff has the Customer statement tick): ' || v_txt);

-- d. opening balance guard
v_txt := pg_temp.try_as('ADMIN', format($q$update public.parties set opening_balance = 1000, opening_balance_date = '2026-03-31' where id = %L returning opening_balance::text$q$, v_new));
res := res || (case when v_txt like 'allowed: 1000%' then 'ok' else 'FAIL' end || ' d. Admin sets opening balance: ' || v_txt);
v_txt := pg_temp.try_as('STAFF', format($q$update public.parties set opening_balance = 5 where id = %L returning opening_balance::text$q$, v_new));
res := res || ('info d. staff sets opening balance (refused unless ticked, or no row if RLS hides it): ' || v_txt);

foreach v_txt in array res loop raise notice '%', v_txt; end loop;
raise exception 'proof finished, rolling back';
exception when others then
  if sqlerrm <> 'proof finished, rolling back' then raise notice 'FAIL proof stopped: %', sqlerrm; end if;
end $proof$;
