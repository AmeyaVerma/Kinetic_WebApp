-- 0315  KP7 step 3: Admin and Staff are the only internal roles. What a Staff person can do is ticked per person (access_grants).
-- (1) Everyone who is not Admin and not an external (customer/agent) login becomes 'staff' (memberships and profiles).
-- (2) Server pieces that picked people BY ROLE NAME now pick them by the tick they hold (helper holds_staff):
--     reminders and alerts recipients, BL-check recipients, lifecycle work assignment, sales-owner list, sales owner stamp, readiness 2FA count.
-- (3) can_read_masters opens for Staff holding any tick (the old rule was "everyone but HR"); has_tab gives Staff with any tick the tabs the role defaults gave.
-- Fedrex logins are left on their current role (that company is built in its own track).
-- (4) member_add_precheck / member_add_finish / set_member_role / set_company_access accept only admin and staff.
-- (5) The restrictive policy "k1 sales see own bookings" is dropped (there is no Sales role any more; the ticks decide who can open bookings).
-- Left in place on purpose (dead code, dropped with the old tables in step 5): legacy_matrix, tab_default, tab_edit_default, sensitive_effective, set_sensitive_role_default, access_fn_roles.

create or replace function public.holds_staff(p_user uuid, p_tenant uuid, p_key text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant and m.role = 'staff')
     and exists (select 1 from public.access_grants g where g.user_id = p_user and g.tenant_id = p_tenant and g.key = p_key)
$$;
revoke all on function public.holds_staff(uuid, uuid, text) from public, anon;
grant execute on function public.holds_staff(uuid, uuid, text) to authenticated;

create or replace function public._kp7_sub(p_name text, p_pairs text[]) returns void language plpgsql as $$
declare d text; i int := 1;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = p_name;
  while i <= array_length(p_pairs, 1) loop
    if position(p_pairs[i] in d) = 0 then raise exception 'function %: expected text not found: %', p_name, p_pairs[i]; end if;
    d := replace(d, p_pairs[i], p_pairs[i + 1]);
    i := i + 2;
  end loop;
  execute d;
end $$;

select public._kp7_sub('enqueue_cutoff_reminders', array['m.tenant_id = r.tenant_id and m.role = ''ops''', 'm.tenant_id = r.tenant_id and public.holds_staff(m.user_id, m.tenant_id, ''kb.shipment.use'')']);
select public._kp7_sub('enqueue_ops_alerts', array[
  'where m.tenant_id = r.tenant_id and m.role = ''ops'' loop', 'where m.tenant_id = r.tenant_id and public.holds_staff(m.user_id, m.tenant_id, ''kb.shipment.use'') loop',
  'where m.tenant_id = r.tenant_id and m.role in (''mnr'', ''admin'') loop', 'where m.tenant_id = r.tenant_id and (m.role = ''admin'' or public.holds_staff(m.user_id, m.tenant_id, ''mnr.alerts.view'')) loop']);
select public._kp7_sub('free_day_warnings', array['m.role in (''documentation'', ''ops'')', 'public.holds_staff(m.user_id, m.tenant_id, ''rb.lifecycle.use'')']);
select public._kp7_sub('sales_owners', array['m.role = ''sales''', 'public.holds_staff(m.user_id, m.tenant_id, ''kbookings.leads.use'')']);
select public._kp7_sub('save_bl_check', array['(m.role in (''admin'', ''documentation'') or m.user_id = s.sales_owner_id)', '(m.role = ''admin'' or public.holds_staff(m.user_id, m.tenant_id, ''rb.documents.check_bl.use'') or m.user_id = s.sales_owner_id)']);
select public._kp7_sub('tg_task_from_step', array['m.role = case nx.owner_role when ''Operations'' then ''ops'' when ''Documentation'' then ''documentation'' when ''Finance'' then ''finance'' when ''Admin'' then ''admin'' end',
  '(case nx.owner_role when ''Admin'' then m.role = ''admin'' when ''Operations'' then public.holds_staff(m.user_id, m.tenant_id, ''rb.lifecycle.use'') when ''Documentation'' then public.holds_staff(m.user_id, m.tenant_id, ''rb.documents.use'') when ''Finance'' then public.holds_staff(m.user_id, m.tenant_id, ''acc.invoices.view'') else false end)']);
select public._kp7_sub('readiness_checks', array['p.role in (''admin'', ''finance'', ''hr'')', 'p.role in (''admin'', ''staff'')', 'Admin, Finance and HR users have 2FA on', 'Admin and Staff users have 2FA on']);
select public._kp7_sub('k1_stamp_sales_owner', array['public.auth_role() = ''sales''', 'public.auth_role() = ''staff'' and public.can(''kbookings.leads.use'')']);
select public._kp7_sub('member_add_precheck', array['p_role not in (''admin'', ''ops'', ''finance'', ''documentation'', ''sales'')', 'p_role not in (''admin'', ''staff'')']);
select public._kp7_sub('member_add_finish', array['p_role not in (''admin'', ''ops'', ''finance'', ''documentation'', ''sales'')', 'p_role not in (''admin'', ''staff'')']);
select public._kp7_sub('set_member_role', array['p_role not in (''admin'', ''ops'', ''finance'', ''sales'', ''mnr'', ''hr'', ''documentation'')', 'p_role not in (''admin'', ''staff'')']);
select public._kp7_sub('set_company_access', array['p_role not in (''admin'', ''ops'', ''finance'', ''sales'', ''mnr'', ''hr'', ''documentation'', ''management'')', 'p_role not in (''admin'', ''staff'')']);

drop function public._kp7_sub(text, text[]);

create or replace function public.can_read_masters() returns boolean language sql stable security definer set search_path to 'public' as
$$ select public.is_admin() or (public.auth_role() = 'staff' and exists (select 1 from public.access_grants g where g.tenant_id = public.auth_tenant_id() and g.user_id = auth.uid())) $$;

-- has_tab (still read by the RKS-tenant tab rules) knows no 'staff' role: staff with any tick keep the tabs the old role defaults gave.
do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'has_tab';
  if position('return public.tab_default(v_role, p_tab);' in d) = 0 then raise exception 'has_tab text not found'; end if;
  d := replace(d, 'return public.tab_default(v_role, p_tab);', 'if v_role = ''staff'' then return exists (select 1 from public.access_grants g where g.tenant_id = v_ten and g.user_id = auth.uid()); end if; return public.tab_default(v_role, p_tab);');
  execute d;
end $$;

drop policy if exists "k1 sales see own bookings" on public.bookings;

update public.memberships set role = 'staff' where role not in ('admin', 'staff', 'customer', 'agent') and not public.is_fedrex_tenant(tenant_id);
update public.profiles p set role = 'staff' where p.role not in ('admin', 'staff', 'customer', 'agent') and not exists (select 1 from public.memberships m where m.user_id = p.id and public.is_fedrex_tenant(m.tenant_id));
