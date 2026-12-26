-- A second run stops here and changes nothing; 3677_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3677 and signature = '(done)') then raise exception '3677 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3677 BL checker for Kinetic freight (D14, S30, F79): on the line's MBL the shipper and the consignee are the forwarders, not the customer's parties, so they are no longer compared with the
-- booking; on an import MBL the consignee has to be Kinetic. This is the rule RKS has since 3402. Switch: bl_check. The RKS answers are the same as before.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

select pg_temp.swaps(3677, 'public.save_bl_check(uuid,jsonb,text)',
  $a$v_mbl := f.slot = 'MBL' and public.is_rks_tenant(f.tenant_id);$a$, $b$v_mbl := f.slot = 'MBL' and public.feature_on(f.tenant_id, 'bl_check');$b$,
  $a$case when v_mbl then 'Consignee (must be RKS Global Logistics)'$a$, $b$case when v_mbl then 'Consignee (must be ' || case when public.is_rks_tenant(f.tenant_id) then 'RKS Global Logistics' else 'Kinetic International Logistics' end || ')'$b$,
  $a$|| case when s.booking_type = 'Import' and v_agent is not true then ' · delivery agent is not '$a$, $b$|| case when v_mbl and v_agent is false then ' · consignee is not Kinetic' when v_mbl then ' differs from the booking' when s.booking_type = 'Import' and v_agent is not true then ' · delivery agent is not '$b$);

insert into public._functions_before (migration, signature, body) values (3677, '(done)', 'select 1');
notify pgrst, 'reload schema';
