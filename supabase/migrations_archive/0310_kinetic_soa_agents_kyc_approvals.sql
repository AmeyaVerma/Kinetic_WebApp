-- 0310  KP5: SOA, Agents, employee KYC and Approvals follow the RKS rules for Kinetic (company switch = ff_rules_tenant, same as the booking rules).
-- (1) Functions moved from is_rks_tenant to ff_rules_tenant: stmt_admin (2 overloads: agent statements), save_agent_rates, kyc_decide (PAN + Aadhaar needed to approve),
--     notify_admins, tg_notify_approval / deleted / error / member (admins are notified of approvals waiting, deletes, page errors, new members).
-- (2) guard_approval_decision: at an RKS-rules company nobody decides their own request, an Admin included -- except the Kinetic-only request kinds (the ones whose
--     Use key is catalogued for Kinetic alone: BL edits, booking requests, repair estimates, ...), which keep Kinetic's old rule so NVOCC work is unchanged.
-- (3) Row rules on agents, agent_contacts, line_detention_slabs and approvals move to ff_rules_tenant, so Kinetic agents/approvals are gated by ticks like RKS.
--     Request kinds that have no tick key in the catalogue (booking_costing, leave_request, ...) stay open to read/update as before, so nothing disappears for Kinetic.
-- Not touched: NVOCC pages and rules, customers' credit/sanctions, parties/leads/quotes/rate_cards row rules (KP6), reports/alerts/digest/push (KP6).

do $$
declare f text; r record; d text; d2 text; n int;
begin
  -- (1) plain switch
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('stmt_admin','save_agent_rates','kyc_decide','notify_admins','tg_notify_approval','tg_notify_deleted','tg_notify_error','tg_notify_member') loop
    d := pg_get_functiondef(r.oid);
    d2 := replace(d, 'public.is_rks_tenant(', 'public.ff_rules_tenant(');
    d2 := replace(d2, 'Agent statements are for RKS only.', 'Agent statements are not switched on for this company.');
    if d2 = d then raise exception 'unexpected function %', r.proname; end if;
    execute d2;
  end loop;

  -- (2) approval decision guard
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'guard_approval_decision';
  d2 := replace(d, 'and not public.is_rks_tenant(old.tenant_id))',
    'and (not public.ff_rules_tenant(old.tenant_id) or exists (select 1 from public.access_catalogue c where c.key = ''appr.type.'' || old.entity_type || ''.use'' and c.company = ''kinetic'')))');
  if d2 = d then raise exception 'unexpected guard_approval_decision'; end if;
  execute d2;

  -- (3) row rules
  for r in select schemaname, tablename, policyname, cmd, qual, with_check from pg_policies
            where schemaname = 'public' and tablename in ('agents','agent_contacts','line_detention_slabs','approvals') and (coalesce(qual,'')||coalesce(with_check,'')) like '%is_rks_tenant(%' loop
    d := case when r.qual is not null then replace(r.qual, 'is_rks_tenant(', 'ff_rules_tenant(') end;
    d2 := case when r.with_check is not null then replace(r.with_check, 'is_rks_tenant(', 'ff_rules_tenant(') end;
    if r.tablename = 'approvals' and r.policyname = 'rks_approvals_read' then
      d := '(' || d || ' OR (NOT EXISTS (SELECT 1 FROM access_catalogue c WHERE c.key = (''appr.type.'' || approvals.entity_type || ''.view''))))';
    elsif r.tablename = 'approvals' and r.policyname = 'rks_approvals_update' then
      d := '(' || d || ' OR (NOT EXISTS (SELECT 1 FROM access_catalogue c WHERE c.key = (''appr.type.'' || approvals.entity_type || ''.use''))))';
    end if;
    execute format('alter policy %I on %I.%I%s%s', r.policyname, r.schemaname, r.tablename,
      case when d is not null then ' using (' || d || ')' else '' end,
      case when d2 is not null then ' with check (' || d2 || ')' else '' end);
  end loop;
end $$;
