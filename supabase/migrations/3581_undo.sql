/* Undo 3581 */
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
begin if n <> 1 then raise exception '3581 undo: swap on %: found % times: %', p_fn, n, left(p_old, 80); end if; execute replace(d, p_old, p_new); end $$;
do $m$ begin
  perform pg_temp.swap('public.md_company_report()', $a$and s.booking_type in ('Import', 'Export')), '[]'::jsonb) || case when public.kl_tenant(v_t) then public._nv_report_bookings(v_t) else '[]'::jsonb end,$a$, $a$and s.booking_type in ('Import', 'Export')), '[]'::jsonb),$a$);
  perform pg_temp.swap('public.md_company_report()', $a$case when (select public.kl_tenant(v_t)) then jsonb_build_object('old', not coalesce(i.made_in_erp, false) and i.status = 'Draft') else '{}'::jsonb end || jsonb_build_object('id', i.id, 'ff', case when (select public.kl_tenant(v_t)) then coalesce(i.ff_shipment_id, i.booking_id) else i.ff_shipment_id end, 'no', coalesce(i.erp_ref, i.invoice_no),$a$, $a$jsonb_build_object('id', i.id, 'ff', i.ff_shipment_id, 'no', coalesce(i.erp_ref, i.invoice_no),$a$);
  perform pg_temp.swap('public.md_company_report()', $a$jsonb_build_object('id', d.id, 'ff', case when (select public.kl_tenant(v_t)) then coalesce(d.ff_shipment_id, d.booking_id) else d.ff_shipment_id end, 'kind', d.kind$a$, $a$jsonb_build_object('id', d.id, 'ff', d.ff_shipment_id, 'kind', d.kind$a$);
  perform pg_temp.swap('public.md_company_report()', $a$'owed', case when public._rks_pay_rules(v_t) then$a$, $a$'owed', case when public.is_rks_tenant(v_t) then$a$);
  perform pg_temp.swap('public.fin_staff_ar(text, date, date)', $a$if p_mode = 'open' and public._rks_pay_rules(v_t) then$a$, $a$if p_mode = 'open' and public.is_rks_tenant(v_t) then$a$);
end $m$;
drop function public.mis_report_data();
drop function public._mis_salaries(uuid, date);
drop function public._nv_report_bookings(uuid);
delete from public._functions_before where migration = 3581 and signature = '(done)';
