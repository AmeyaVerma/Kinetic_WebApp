-- 0320  KP7 step 5c (Ameya chose "retire it"): the old coarse tab layer (View/Edit per module per person) is gone. The ticks (access_grants) are the one place where access is decided.
-- (1) The read rules that asked "does this person have the tab?" now ask the matching ticks, and keep passing for companies not on the RKS booking rules (as has_tab did):
--     bl_checks, ff_edit_log, leads, parties, quotes, rate_cards, and the ff-doc-files storage rule.
-- (2) Where the tab check was only the unused second argument of acc_gate / acc_gate_any, it is now false (the ticks already decided).
-- (3) The edit guard on invoices, invoice_lines and parties is dropped: their write rules already ask the ticks (acc_gate / master_w).
-- (4) Dropped: has_tab, has_any_tab, has_tab_edit, tab_effective, tab_default, tab_edit_default, person_access, set_tab_access, set_tab_grant, reset_tab_grants, guard_tab_edit, and the table tab_grants (7 rows: Chitra customers, TEST logins).
do $mig$
declare r record; q text; w text; s text; d text; n int := 0;
  gen constant text := '(public\.)?has_(any_tab|tab_edit|tab)\((?:[^()]|\([^()]*\))*\)';
begin
  alter policy "bl checks read" on public.bl_checks using ((tenant_id = (select public.auth_tenant_id())) and (select (not public.ff_rules_tenant(public.auth_tenant_id())) or public.acc_gate_any(array['rb.documents.view', 'kb.documents.view'], false)));
  alter policy "read ff edit log" on public.ff_edit_log using ((tenant_id = (select public.auth_tenant_id())) and (select (not public.ff_rules_tenant(public.auth_tenant_id())) or public.acc_gate_any(array['bookings.list.view', 'kbookings.ff_list.view', 'rb.shipment.view', 'rb.documents.view', 'kb.documents.view'], false)));
  alter policy "rks_tab_select" on public.leads using ((not public.is_rks_tenant(tenant_id)) or (select (not public.ff_rules_tenant(public.auth_tenant_id())) or public.acc_gate_any(array['bookings.list.view', 'kbookings.ff_list.view', 'rb.shipment.view', 'cust.list.view', 'kbookings.leads.view'], false)));
  alter policy "rks_tab_select" on public.parties using ((not public.is_rks_tenant(tenant_id)) or (select (not public.ff_rules_tenant(public.auth_tenant_id())) or public.can_read_masters()));
  alter policy "rks_tab_select" on public.quotes using ((not public.is_rks_tenant(tenant_id)) or (select (not public.ff_rules_tenant(public.auth_tenant_id())) or public.acc_gate_any(array['bookings.list.view', 'kbookings.ff_list.view', 'rb.shipment.view', 'kbookings.quotations.view'], false)));
  alter policy "rks_tab_select" on public.rate_cards using ((not public.is_rks_tenant(tenant_id)) or (select (not public.ff_rules_tenant(public.auth_tenant_id())) or public.acc_gate_any(array['bookings.list.view', 'kbookings.ff_list.view', 'rb.shipment.view', 'rb.rates.view'], false)));
  alter policy "rks tab documents files" on storage.objects using ((bucket_id <> 'ff-doc-files') or ((storage.foldername(name))[2] = any (array['agents', 'soa', 'fx'])) or (not public.is_rks_tenant(public.auth_tenant_id())) or (select public.acc_gate_any(array['rb.documents.view', 'kb.documents.view'], false)));

  for r in select p.polname, ns.nspname, c.relname, pg_get_expr(p.polqual, p.polrelid) q, pg_get_expr(p.polwithcheck, p.polrelid) w
           from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace ns on ns.oid = c.relnamespace
           where pg_get_expr(p.polqual, p.polrelid) ~ 'has_(any_tab|tab_edit|tab)\(' or pg_get_expr(p.polwithcheck, p.polrelid) ~ 'has_(any_tab|tab_edit|tab)\(' loop
    q := regexp_replace(r.q, gen, 'false', 'g'); w := regexp_replace(r.w, gen, 'false', 'g');
    if q ~ 'has_(any_tab|tab_edit|tab)\(' or w ~ 'has_(any_tab|tab_edit|tab)\(' then raise exception 'policy % on %: unexpected tab form', r.polname, r.relname; end if;
    s := format('alter policy %I on %I.%I', r.polname, r.nspname, r.relname);
    if q is not null then s := s || ' using (' || q || ')'; end if;
    if w is not null then s := s || ' with check (' || w || ')'; end if;
    execute s; n := n + 1;
  end loop;

  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'set_company_access';
  if position('delete from public.tab_grants where user_id = p_user and tenant_id = p_tenant;' in d) = 0 then raise exception 'set_company_access text not found'; end if;
  execute replace(d, 'delete from public.tab_grants where user_id = p_user and tenant_id = p_tenant;', '');
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'set_member_role';
  if position('delete from public.tab_grants where user_id = p_user and tenant_id = v_ten;' in d) = 0 then raise exception 'set_member_role text not found'; end if;
  execute replace(d, 'delete from public.tab_grants where user_id = p_user and tenant_id = v_ten;', '');

  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname not in ('has_tab', 'has_any_tab', 'has_tab_edit', 'tab_effective', 'tab_default', 'tab_edit_default', 'person_access', 'set_tab_access', 'set_tab_grant', 'reset_tab_grants', 'guard_tab_edit')
           and pg_get_functiondef(p.oid) ~ 'has_(any_tab|tab_edit|tab)\(' loop
    d := regexp_replace(pg_get_functiondef(r.oid), gen, 'false', 'g');
    if d ~ 'has_(any_tab|tab_edit|tab)\(' then raise exception 'function %: unexpected tab form', r.proname; end if;
    execute d; n := n + 1;
  end loop;
  raise notice 'rewrote % policies and functions', n;
end $mig$;

drop trigger a0_guard_tab_edit on public.invoices;
drop trigger a0_guard_tab_edit on public.invoice_lines;
drop trigger a0_guard_tab_edit on public.parties;
drop function public.guard_tab_edit();
drop function public.person_access(uuid);
drop function public.set_tab_access(uuid, text, boolean, boolean);
drop function public.set_tab_grant(uuid, text, boolean);
drop function public.reset_tab_grants(uuid);
drop function public.has_tab_edit(text);
drop function public.has_any_tab(text[]);
drop function public.has_tab(text);
drop function public.tab_effective(uuid, uuid, text, text, boolean);
drop function public.tab_default(text, text);
drop function public.tab_edit_default(text, text);
drop table public.tab_grants;
