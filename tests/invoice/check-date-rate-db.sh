#!/usr/bin/env bash
# The approvers' check names a wrong invoice date and a line without a rate, keeps comparing the exchange rate, and writes decimals (SQL 4029). On a LOCAL copy only, nothing is kept: tests/invoice/check-date-rate-db.sh <db>
set -euo pipefail
psql -XAtq -v ON_ERROR_STOP=1 -d "${1:?a local copy}" <<'SQL'
begin;
do $$
declare t record; u uuid := (select id from public.profiles where name = 'Siddharth Singh'); i uuid; b uuid; r jsonb; today date := (now() at time zone 'Asia/Kolkata')::date; n int := 0;
begin
  for t in select id, portal_code from public.tenants where portal_code in ('rks', 'kinetic') loop
    update public.profiles set active_tenant_id = t.id where id = u;
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('app.auth_tenant_c', '', true), set_config('app.erp_invoice_fn', '1', true);
    delete from public.fx_rates where tenant_id = t.id; insert into public.fx_rates (tenant_id, rate_date, currency, rate_inr, proof_path, proof_name) values (t.id, today - 1, 'USD', 90, 'test', 'test');
    select x.id into i from public.invoices x where x.tenant_id = t.id and x.doc_kind = 'Proforma' and x.made_in_erp and x.locked_at is null and x.deleted_at is null and x.currency = 'INR' and exists (select 1 from public.invoice_lines l where l.invoice_id = x.id) order by x.created_at desc limit 1;
    assert i is not null, 'a proforma to test on: ' || t.portal_code;
    update public.invoice_lines set currency = 'USD', ex_rate = 8.5, rate = 82.5 where id = (select id from public.invoice_lines where invoice_id = i order by line_no limit 1);
    update public.invoice_lines set rate = 10 where invoice_id = i and coalesce(rate, 0) = 0;
    update public.invoices set invoice_date = today, saved_at = now() where id = i; r := public.invoice_check(i);
    assert r::text like '%USD at 8.5 is below%' and r::text not like '%The invoice date is%' and r::text not like '%No rate on%', 'a right date: ' || r;
    update public.invoices set invoice_date = today + 365 where id = i; r := public.invoice_check(i);
    assert r::text like '%USD at 8.5 is below%', 'the rate is still compared: ' || r; assert r::text like '%in the future%', 'and the date is named';
    update public.invoices set invoice_date = today - 31 where id = i; r := public.invoice_check(i); assert r::text like '%31 days before it was saved%', 'an old date: ' || r;
    update public.invoices set invoice_date = today - 30 where id = i; r := public.invoice_check(i); assert r::text not like '%The invoice date is%', '30 days is fine';
    update public.invoice_lines set rate = 0, particulars = 'TEST CHARGE' where id = (select id from public.invoice_lines where invoice_id = i order by line_no limit 1); r := public.invoice_check(i);
    assert r::text like '%No rate on TEST CHARGE%', 'a line without a rate: ' || r; n := n + 1;
  end loop;
  assert n = 2, 'RKS and Kinetic';
  assert trim(to_char(82.5, 'FM999,999,990.99'), '.') = '82.5' and trim(to_char(1127, 'FM999,999,990.99'), '.') = '1,127', 'decimals are written';
  assert not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and pg_get_functiondef(p.oid) like '%0.##%'), 'no function drops decimals';
end $$;
rollback;
SQL
echo "invoice check, date and rate: database proof passed"
