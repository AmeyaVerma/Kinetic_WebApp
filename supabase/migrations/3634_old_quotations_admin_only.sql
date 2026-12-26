-- A second run stops here and changes nothing; 3634_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3634 and signature = '(done)') then raise exception '3634 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3634 (A9: Y22): the lines and vendor prices of the old quotations hold vendor names and amounts, and the plain freight right opened them. At RKS and Kinetic
-- only Admins read or write them now, by the same rule as ff_vendor_lines. Fedrex is not changed. The tables are empty and the page is closed: this is before anyone opens it again.
do $p$ declare t text; begin
  foreach t in array array['quotation_lines', 'quotation_vendor_quotes'] loop
    execute format('drop policy if exists rks_money_admin_only on public.%I', t);
    execute format('create policy rks_money_admin_only on public.%I as restrictive for all to authenticated using ((not public.ff_rules_tenant(tenant_id)) or public.money_visible(tenant_id)) with check ((not public.ff_rules_tenant(tenant_id)) or public.money_visible(tenant_id))', t);
  end loop;
end $p$;

insert into public._functions_before (migration, signature, body) values (3634, '(done)', 'select 1');
notify pgrst, 'reload schema';
