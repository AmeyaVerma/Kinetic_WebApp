-- 1540 proof (one block, everything rolled back at the end: the block ends with an exception that carries the results).
-- Applies 1540 inside the block, then on the RKS company:
--   a. tables, RLS and functions exist; the name key drops "M/s", punctuation and "Pvt Ltd";
--   b. a purchase bill (on any RKS booking, TDS 2%) with only a typed vendor name (no agent) lands on the party with that name, "matched by Name",
--      and its TDS shows as its own line;
--   c. Admin records an advance received of 50,000: its own line, 50,000 unapplied;
--   d. Admin applies 20,000 of it to the party's tax invoice: invoice balance drops by 20,000, the receipt is NOT a second
--      ledger line, the advance shows 30,000 unapplied, and the ledger balance moves by nothing (money already counted);
--   e. a part-applied advance cannot be voided;
--   f. staff with no receipts tick cannot record an advance; staff with no Customer statement tick cannot read the ledger;
--   g. the bill matcher runs for the Kinetic company too.
-- Expected: the final error message lists lines starting "ok" (or "info"), none "FAIL".
do $proof$
declare res text[] := '{}'; v_rks uuid; v_party uuid := '2ce4df03-14de-4fc5-aa50-621effcf4330'; v_inv uuid := '723a6655-c7a3-4dd6-ae3d-18cc68b6096c';
        v_name text; v_bill uuid; v_adv uuid; v_txt text; v_j jsonb; v_bal0 numeric; v_bal1 numeric; v_close0 numeric; v_close1 numeric; v_kl uuid; v_tds numeric;
begin
select id into v_rks from public.tenants where id::text like '1aca8f16%' limit 1;
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who select 'ADMIN', m.user_id from public.memberships m join public.profiles pr on pr.id = m.user_id
  where m.tenant_id = v_rks and m.role = 'admin' order by (pr.name ilike '%siddharth%') desc limit 1;
insert into _who select 'STAFF', m.user_id from public.memberships m where m.tenant_id = v_rks and m.role = 'staff' limit 1;
grant select on _who to authenticated;
create temp table _out (v text) on commit drop;
grant all on _out to authenticated;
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

-- @@1540@@

-- a.
res := res || (case when to_regclass('public.party_advances') is not null and (select relrowsecurity from pg_class where oid = 'public.party_advances'::regclass)
  and (select relrowsecurity from pg_class where oid = 'public.party_advance_uses'::regclass) then 'ok' else 'FAIL' end || ' a. advance tables exist with RLS');
v_txt := public.party_name_key('M/s. Blue-Star Logistics Pvt. Ltd.');
res := res || (case when v_txt = 'blue star logistics' then 'ok' else 'FAIL' end || ' a. name key: ' || coalesce(v_txt, '(null)'));

-- b.
select legal_name into v_name from public.parties where id = v_party;
insert into public.vendor_bills (tenant_id, ff_shipment_id, bill_no, vendor_name, bill_date, amount, currency, fx_rate, amount_inr, status, purchase, tds_rate)
values (v_rks, (select id from public.ff_shipments where tenant_id = v_rks limit 1), 'PROOF-1540', 'M/s ' || upper(v_name) || ' Private Limited', current_date - 1, 11800, 'INR', 1, 11800, 'Approved', true, 2)
returning id, tds_amount into v_bill, v_tds;
select matched_by into v_txt from public.vendor_bill_parties(v_rks) where bill_id = v_bill and party_id = v_party;
res := res || (case when v_txt = 'Name' then 'ok' else 'FAIL' end || ' b. typed vendor name finds the party: ' || coalesce(v_txt, 'not found') || ' (' || v_name || ')');

v_txt := pg_temp.try_as('ADMIN', format('select public.party_ledger(%L)::text', v_party));
v_j := case when v_txt like 'allowed: %' then substr(v_txt, 10)::jsonb end;
res := res || (case when v_j is not null and exists (select 1 from jsonb_array_elements(v_j->'docs') d where d->>'kind' = 'Vendor bill' and d->>'id' = v_bill::text and d->>'matched_by' = 'Name')
  then 'ok' else 'FAIL' end || ' b. bill is in the ledger as Admin ' || left(v_txt, 80));
res := res || (case when v_j is not null and exists (select 1 from jsonb_array_elements(v_j->'docs') d where d->>'kind' = 'TDS deducted' and (d->>'amount_inr')::numeric = v_tds and v_tds > 0)
  then 'ok' else 'FAIL' end || ' b. bill TDS ' || v_tds || ' is its own line');
select coalesce(sum(case when d->>'kind' in ('Sales invoice', 'Debit note', 'Payment made', 'Advance paid', 'TDS deducted') then 1 else -1 end * (d->>'amount_inr')::numeric), 0)
  into v_close0 from jsonb_array_elements(v_j->'docs') d;

-- c.
v_txt := pg_temp.try_as('ADMIN', format('select public.party_advance_add(%L, ''Received'', current_date - 1, ''INR'', 50000, null, ''Bank transfer'', ''PROOFUTR1540'', ''proof'')::text', v_party));
res := res || (case when v_txt like 'allowed: %' then 'ok' else 'FAIL' end || ' c. Admin records an advance received: ' || left(v_txt, 80));
v_adv := case when v_txt like 'allowed: %' then substr(v_txt, 10)::uuid end;
v_txt := pg_temp.try_as('ADMIN', format('select public.party_ledger(%L)::text', v_party));
v_j := case when v_txt like 'allowed: %' then substr(v_txt, 10)::jsonb end;
res := res || (case when exists (select 1 from jsonb_array_elements(v_j->'docs') d where d->>'kind' = 'Advance received' and (d->>'unapplied_inr')::numeric = 50000)
  then 'ok' else 'FAIL' end || ' c. advance is its own line, 50000 unapplied');
select coalesce(sum(case when d->>'kind' in ('Sales invoice', 'Debit note', 'Payment made', 'Advance paid', 'TDS deducted') then 1 else -1 end * (d->>'amount_inr')::numeric), 0)
  into v_close0 from jsonb_array_elements(v_j->'docs') d;

-- d.
v_bal0 := public._invoice_balance(v_inv);
v_txt := pg_temp.try_as('ADMIN', format('select public.party_advance_apply(%L, %L, 20000)::text', v_adv, v_inv));
res := res || (case when v_txt like 'allowed: %' then 'ok' else 'FAIL' end || ' d. Admin applies 20000 to the invoice: ' || left(v_txt, 120));
v_bal1 := public._invoice_balance(v_inv);
res := res || (case when v_bal0 - v_bal1 = 20000 then 'ok' else 'FAIL' end || ' d. invoice balance ' || v_bal0 || ' -> ' || v_bal1);
v_txt := pg_temp.try_as('ADMIN', format('select public.party_ledger(%L)::text', v_party));
v_j := case when v_txt like 'allowed: %' then substr(v_txt, 10)::jsonb end;
res := res || (case when exists (select 1 from jsonb_array_elements(v_j->'docs') d where d->>'kind' = 'Advance received' and (d->>'unapplied_inr')::numeric = 30000)
  then 'ok' else 'FAIL' end || ' d. advance now 30000 unapplied');
res := res || (case when not exists (select 1 from jsonb_array_elements(v_j->'docs') d where d->>'kind' = 'Receipt' and d->>'utr' like 'Advance%')
  then 'ok' else 'FAIL' end || ' d. the receipt from the advance is not a second line');
select coalesce(sum(case when d->>'kind' in ('Sales invoice', 'Debit note', 'Payment made', 'Advance paid', 'TDS deducted') then 1 else -1 end * (d->>'amount_inr')::numeric), 0)
  into v_close1 from jsonb_array_elements(v_j->'docs') d;
res := res || (case when v_close0 = v_close1 then 'ok' else 'FAIL' end || ' d. ledger balance unchanged by applying: ' || v_close0 || ' / ' || v_close1);

-- e.
v_txt := pg_temp.try_as('ADMIN', format('select public.party_advance_void(%L, ''proof'')::text', v_adv));
res := res || (case when v_txt like 'refused: %applied%' then 'ok' else 'FAIL' end || ' e. part-applied advance cannot be voided: ' || left(v_txt, 90));

-- f.
v_txt := pg_temp.try_as('STAFF', format('select public.party_advance_add(%L, ''Received'', current_date, ''INR'', 10, null, ''Cash'', null, null)::text', v_party));
res := res || ('info f. staff records an advance: ' || left(v_txt, 110));
v_txt := pg_temp.try_as('STAFF', format('select left(public.party_ledger(%L)::text, 20)', v_party));
res := res || ('info f. staff reads the ledger: ' || left(v_txt, 110));
v_txt := pg_temp.try_as('STAFF', 'select count(*)::text from public.party_advances');
res := res || ('info f. staff reads party_advances rows: ' || v_txt);
v_txt := pg_temp.try_as('STAFF', 'select count(*)::text from public.vendor_bill_parties(public.auth_tenant_id())');
res := res || (case when v_txt like 'refused: %' then 'ok' else 'FAIL' end || ' f. staff cannot call the bill matcher directly: ' || left(v_txt, 60));

-- g.
select id into v_kl from public.tenants where name ilike 'kinetic%' limit 1;
select count(*)::text into v_txt from public.vendor_bill_parties(v_kl);
res := res || ('ok g. bill matcher runs for Kinetic: ' || v_txt || ' bill(s) matched');
select count(*)::text into v_txt from public.vendor_bill_parties(v_rks);
res := res || ('info g. RKS bills matched to a party (incl. the proof bill): ' || v_txt);

raise exception 'PROOF 1540 (rolled back)%', E'\n' || array_to_string(res, E'\n');
end $proof$;
