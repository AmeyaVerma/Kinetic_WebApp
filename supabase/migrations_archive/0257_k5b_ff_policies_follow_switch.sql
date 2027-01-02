-- 0257 (Kinetic K5b-2: per-person tab checks and the Freight FWD table policies follow the per-company switch). APPLIED 7 Dec 2026 on Ameya's yes, via execute_sql as one transaction (no migration-history entry).
-- Apply through execute_sql as ONE transaction (begin; ... commit;) like 0254-0256.
-- Same method as 0253: every test "is this company RKS" (is_rks_tenant) in the objects below becomes ff_rules_tenant (RKS true, Kinetic false today),
-- so NOTHING changes for either company after this migration. K5c later flips Kinetic's switch.
-- Switched here (Freight FWD only):
--   functions: has_tab, has_tab_edit (per-person tab ticks), guard_booking_rules, guard_no_booking_delete, year_open_bookings, close_period
--   row policies on: ff_shipments, ff_containers, ff_legs, ff_documents, ff_doc_files, ff_doc_drafts, ff_container_activity_marks, ff_lifecycle_ticks, ff_rate_lines
-- NOT switched on purpose (shared with NVOCC or Kinetic-owned, decided in later phases): invoices, invoice_lines, vendor_bills (K10/K9), parties/quotes/leads,
--   masters (vessels, lines, ports...), agents, approvals, notifications, push, digests, KYC, FX proof, credit-note rules, numbering, Zoho.
-- K5c WARNING: when the switch goes ON for Kinetic, has_tab starts enforcing per-person ticks for Kinetic staff (defaults come from tab_default by role).

do $$
declare r record; d text; nd text; n int := 0;
  fns text[] := array['has_tab', 'has_tab_edit', 'guard_booking_rules', 'guard_no_booking_delete', 'year_open_bookings', 'close_period'];
  tbls text[] := array['ff_shipments', 'ff_containers', 'ff_legs', 'ff_documents', 'ff_doc_files', 'ff_doc_drafts', 'ff_container_activity_marks', 'ff_lifecycle_ticks', 'ff_rate_lines'];
  q text; c text;
begin
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any (fns) loop
    d := pg_get_functiondef(r.oid);
    nd := replace(d, 'public.is_rks_tenant(', 'public.ff_rules_tenant(');
    nd := regexp_replace(nd, '(^|[^_.a-z])is_rks_tenant\(', '\1ff_rules_tenant(', 'g');
    nd := regexp_replace(nd, 'exists \(select 1 from public\.tenants (\w+) where \1\.id = ([a-z_.]+) and \1\.name ilike ''rks%''\)', 'public.ff_rules_tenant(\2)', 'g');
    if nd ~* 'ilike ''rks%''' then raise exception 'K5b: % still has a name test', r.proname; end if;
    if nd = d then raise exception 'K5b: % had no company test to switch', r.proname; end if;
    execute nd; n := n + 1;
  end loop;
  for r in select pol.polname, cl.relname, pg_get_expr(pol.polqual, pol.polrelid) uq, pg_get_expr(pol.polwithcheck, pol.polrelid) wc
             from pg_policy pol join pg_class cl on cl.oid = pol.polrelid
            where cl.relnamespace = 'public'::regnamespace and cl.relname = any (tbls)
              and (coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') like '%is_rks_tenant(%' or coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') like '%is_rks_tenant(%') loop
    q := replace(coalesce(r.uq, ''), 'is_rks_tenant(', 'ff_rules_tenant(');
    c := replace(coalesce(r.wc, ''), 'is_rks_tenant(', 'ff_rules_tenant(');
    execute format('alter policy %I on public.%I %s %s', r.polname, r.relname,
      case when r.uq is not null then 'using (' || q || ')' else '' end,
      case when r.wc is not null then 'with check (' || c || ')' else '' end);
    n := n + 1;
  end loop;
  raise notice 'K5b-2: % objects switched', n;
end $$;
