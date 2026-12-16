-- 1260 (KR1a, 16 Dec): Kinetic gets the RKS row rules (Ameya: "Kinetic = RKS"; KR0 inventory section 2b).
-- About 70 RLS policies limited RKS logins with is_rks_tenant(...) only, so on Kinetic none of those limits applied:
--   money rows Admin only (rks_money_admin_only), master writes by Use tick (rks_tab_write_*), own-company rows only
--   (rks_own_rows_only, rks_company_only: separate masters per company, PM answer 5), outbox, HR read, rate cards Admin only,
--   leads/parties/quotes/rate cards read by tick (rks_tab_select), vendor buy side, booking document files, FX proof upload, FX rate writes.
-- Each one now reads ff_rules_tenant(...), which is true for RKS (always) and for Kinetic (tenants.ff_rks_rules), false for Fedrex.
-- RKS is unchanged: for an RKS tenant ff_rules_tenant() = is_rks_tenant() = true. Fedrex is unchanged: both are false.
-- Only USING / WITH CHECK text changes (same policy names, same permissive/restrictive, same command).
-- Undo copy kept in public._policies_1260_before (closed to logins); 1260_undo.sql puts every policy back from it.

create table if not exists public._policies_1260_before as
select schemaname, tablename, policyname, qual, with_check
  from pg_policies
 where schemaname in ('public', 'storage')
   and (coalesce(qual, '') || coalesce(with_check, '')) like '%is_rks_tenant(%';
revoke all on public._policies_1260_before from anon, authenticated;

do $$
declare r record; v_sql text; n int := 0;
begin
  for r in select * from public._policies_1260_before loop
    v_sql := format('alter policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
    if r.qual is not null then v_sql := v_sql || ' using (' || replace(r.qual, 'is_rks_tenant(', 'ff_rules_tenant(') || ')'; end if;
    if r.with_check is not null then v_sql := v_sql || ' with check (' || replace(r.with_check, 'is_rks_tenant(', 'ff_rules_tenant(') || ')'; end if;
    execute v_sql;
    n := n + 1;
  end loop;
  raise notice '1260: % policies now read ff_rules_tenant', n;
end $$;
