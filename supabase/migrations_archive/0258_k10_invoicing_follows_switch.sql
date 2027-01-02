-- 0258 (Kinetic K10: invoicing money rules follow the per-company switch). APPLIED 7 Dec 2026 on Ameya's yes, via execute_sql as one transaction (no migration-history entry).
-- Apply through execute_sql as ONE transaction (begin; ... commit;) like 0254-0257 (apply_migration crashes the connector).
-- Same method as 0253/0257: "is this company RKS" (is_rks_tenant / name ilike 'rks%') becomes ff_rules_tenant (RKS true, Kinetic false today),
-- so NOTHING changes for either company after this migration. K5c later flips Kinetic's switch and Kinetic then invoices by the RKS rules.
-- Switched (money rules only):
--   save_invoice: per-line currency and exchange rate, USD = zero-rated under LUT, INR total from the lines.
--   create_tax_invoice: a Credit Note or Debit Note needs an approved Admin approval first.
--   guard_fx_rate (a rate needs its proof), request_invoice_identity_change.
--   row policies: invoices, invoice_lines, vendor_bills (per-person Accounts / Freight tab check), fx_rates (only Admin/Finance enter a rate).
-- KEPT on the company name on purpose (Kinetic's own numbering, K2): save_invoice's number for Proforma/Credit/Debit (KLPF/KLCN/KLDN, continuous, no yearly restart),
--   create_tax_invoice's Proforma to KLINV renumbering, allocate_invoice_number (continuous key 'ALL').

do $$
declare d text; nd text; r record; n int := 0; q text; c text;
begin
  -- save_invoice: the rules flag follows the switch; the numbering branch keeps the company-name test
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'save_invoice';
  nd := replace(d, 'select exists (select 1 from public.tenants t where t.id = v_ten and t.name ilike ''rks%'') into v_rks;', 'select public.ff_rules_tenant(v_ten) into v_rks;');
  if nd = d then raise exception 'K10: save_invoice rules test not found'; end if;
  d := nd;
  nd := replace(d, E'    if v_rks then\n      v_pre := case v_kind when ''Proforma'' then ''PF''', E'    if exists (select 1 from public.tenants t where t.id = v_ten and t.name ilike ''rks%'') then\n      v_pre := case v_kind when ''Proforma'' then ''PF''');
  if nd = d then raise exception 'K10: save_invoice numbering test not found'; end if;
  execute nd; n := n + 1;

  -- create_tax_invoice: notes need approval by the switch; Proforma renumbering stays by company name
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'create_tax_invoice';
  nd := replace(d, 'select exists (select 1 from public.tenants t where t.id = inv.tenant_id and t.name ilike ''rks%'') into v_rks;', 'select public.ff_rules_tenant(inv.tenant_id) into v_rks;');
  if nd = d then raise exception 'K10: create_tax_invoice rules test not found'; end if;
  d := nd;
  nd := replace(d, 'if not v_rks and inv.doc_kind = ''Proforma'' then', 'if not exists (select 1 from public.tenants t where t.id = inv.tenant_id and t.name ilike ''rks%'') and inv.doc_kind = ''Proforma'' then');
  if nd = d then raise exception 'K10: create_tax_invoice numbering test not found'; end if;
  execute nd; n := n + 1;

  -- the two small functions
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('guard_fx_rate', 'request_invoice_identity_change') loop
    d := pg_get_functiondef(r.oid);
    nd := replace(d, 'public.is_rks_tenant(', 'public.ff_rules_tenant(');
    if nd = d then raise exception 'K10: % had no company test', r.proname; end if;
    execute nd; n := n + 1;
  end loop;

  -- row policies
  for r in select pol.polname, cl.relname, pg_get_expr(pol.polqual, pol.polrelid) uq, pg_get_expr(pol.polwithcheck, pol.polrelid) wc
             from pg_policy pol join pg_class cl on cl.oid = pol.polrelid
            where cl.relnamespace = 'public'::regnamespace and cl.relname in ('invoices', 'invoice_lines', 'vendor_bills', 'fx_rates')
              and (coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') like '%is_rks_tenant(%' or coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') like '%is_rks_tenant(%') loop
    q := replace(coalesce(r.uq, ''), 'is_rks_tenant(', 'ff_rules_tenant(');
    c := replace(coalesce(r.wc, ''), 'is_rks_tenant(', 'ff_rules_tenant(');
    execute format('alter policy %I on public.%I %s %s', r.polname, r.relname,
      case when r.uq is not null then 'using (' || q || ')' else '' end,
      case when r.wc is not null then 'with check (' || c || ')' else '' end);
    n := n + 1;
  end loop;
  raise notice 'K10: % objects switched', n;
end $$;
