-- 4080 (kr/152, siddharth, 30 Dec 2026, A17). Kinetic: Invoicing > Reports and what customers owe are without NVOCC for people who may not see NVOCC amounts.
-- The same rule as the invoice list has had since 1007 (kl_invoice_amount_ok). Admins and the "NVOCC amounts" tick see everything as before; RKS is not touched.
-- After 4078. Undo: 4080_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4080) then raise exception '4080 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4078) then raise exception 'Run 4078 first. Nothing was changed.'; end if;
end $g$;
create function pg_temp.swap(s text, a text, b text, n int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> n then raise exception '4080: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4080, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;
-- what the signed-in person may see of it: one rule for the list, the reports and the totals
create function public._rks_owed_seen(p_tenant uuid)
returns table(doc_id text, src text, part text, doc_no text, doc_kind text, party_id uuid, party text, doc_date date, due_date date, currency text, balance numeric, inr numeric, ff_shipment_id uuid, days_late integer, booking_id uuid, booking_ref text)
language sql stable security definer set search_path = '' as $f$
  select * from public._rks_owed(p_tenant) x where case when x.src = 'erp' then public.kl_invoice_amount_ok(x.doc_id::uuid) else true end $f$;
revoke all on function public._rks_owed_seen(uuid) from public, anon, authenticated;
select pg_temp.swap('public.rks_customers_owe(boolean)', 'public._rks_owed(v_t)', 'public._rks_owed_seen(v_t)', 3);
select pg_temp.swap('public.rks_invoice_report(boolean)', 'where i.tenant_id = v_t and i.type = ''AR'' and i.deleted_at is null', 'where i.tenant_id = v_t and i.type = ''AR'' and i.deleted_at is null and public.kl_invoice_amount_ok(i.id)');
select pg_temp.swap('public.rks_pay_gaps(boolean)', 'where i.tenant_id = v_t and i.type = ''AR'' and i.deleted_at is null', 'where i.tenant_id = v_t and i.type = ''AR'' and i.deleted_at is null and public.kl_invoice_amount_ok(i.id)');
select pg_temp.swap('public.rks_receipts_report(boolean)', 'where r.tenant_id = v_t and r.voided_at is null and i.type = ''AR'' and i.deleted_at is null', 'where r.tenant_id = v_t and r.voided_at is null and i.type = ''AR'' and i.deleted_at is null and public.kl_invoice_amount_ok(i.id)');
insert into public._functions_before (migration, signature, body) values (4080, '(done)', 'select 1');
notify pgrst, 'reload schema';
