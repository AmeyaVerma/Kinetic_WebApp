-- A second run stops here and changes nothing; 3567_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3567 and signature = '(done)') then raise exception '3567 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3567 Kinetic: customers see the shipping line, never the Master BL number (D14). RKS has had this since the audit.
--  freight: the customer's arrival sheet loses the MBL number; the line stays. NVOCC: the customer's booking shows the line when one is typed.
-- helpers of this file only: keep the body for the undo, then change one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
create or replace function public.hide_mbl_rule(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$ select public.is_rks_tenant(p_tenant) or public._kl_feature(p_tenant, 'customers_no_mbl') $function$;
revoke all on function public.hide_mbl_rule(uuid) from public, anon;
grant execute on function public.hide_mbl_rule(uuid) to authenticated, service_role;
insert into public.kl_settings (tenant_id, key, value, note, updated_by) select t.id, 'customers_no_mbl', 'true', 'Customers see the shipping line, never the Master BL number', 'migration 3567' from public.tenants t where public.kl_tenant(t.id) on conflict (tenant_id, key) do nothing;
select pg_temp.swap(3567, 'public.dsr_customer_sheet(text)', 'not public.is_rks_tenant(v_t) then x.mbl_no', 'not public.hide_mbl_rule(v_t) then x.mbl_no');
select pg_temp.swap(3567, 'public.kl_customer_booking(uuid)', $a$'vessel', b.vessel_name,$a$, $b$'line', nullif(btrim(b.shipping_line), ''), 'vessel', b.vessel_name,$b$);

insert into public._functions_before (migration, signature, body) values (3567, '(done)', 'select 1');
