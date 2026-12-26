-- A second run stops here and changes nothing; 3735_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3735 and signature = '(done)') then raise exception '3735 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3735 (test of the joined round two): doors that stood open.
--  1. The net, balance and payments of an agent's statement, and the answer given in his name: only an Admin and that agent's own Admin or Accounts login.
--     "agent of the login = agent of the statement" is null for a login without an agent, and "not null" let everybody through.
--  2. The full copy kept when a booking number is used again holds buy and sell: Admins only. Staff get the few facts the booking page shows from rks_previous_uses.
--  3. The totals (buy, margin) of the old quotes and quotations: Admins only at RKS and Kinetic, like their lines (3634).
--  4. RKS customer portal: the account statement stays hidden for every customer login, of every role, also when it is called directly (owner, 26 Dec: hidden for now, to be decided later). Our own
--     staff read it as before; Kinetic keeps its rule by role (3624).
--  5. The quoted sell of a booking: not for portal logins; at RKS and Kinetic for Admins only. Asking for a discount works as before.
--  6. Portal logins: no VGM list, no reasons why a booking cannot be used again, no rate context, no numbers of our series, and none of three internal BL tables.
--     A login that was closed is held too (_portal_fenced, 2820): its portal account is gone, so portal_kind() is null, but the person is still a customer or an agent.
--  7. The path of an issued invoice copy only for the people who may issue; the box summary only from inside; the old salary tables at Kinetic only for Admins.
--  8. "Someone else changed this" was raised with a code on which the server tries the save again and again without answering. Now it is answered at once.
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

-- 1
select pg_temp.swaps(3735, 'public.kl_settlement_balance(uuid)', $a$(public.portal_agent_id() = s.agent_id and s.status <> 'draft')$a$, $b$coalesce(public.portal_kind() = 'agent' and public.portal_agent_id() = s.agent_id and s.status <> 'draft' and public._kl_portal_money(), false)$b$);
select pg_temp.swaps(3735, 'public.kl_settlement_agent_answer(uuid,boolean,text)', $a$or public.portal_agent_id() = l.agent_id)$a$, $b$or coalesce(public.portal_kind() = 'agent' and public.portal_agent_id() = l.agent_id and public._kl_portal_money(), false))$b$);

-- 2
create policy "the full old copy is for Admins" on public.ff_reuse_history as restrictive for select to authenticated using (public.money_visible(tenant_id));
create function public.rks_previous_uses(p_ff uuid) returns table (id uuid, reason text, approved_by_name text, requested_by_name text, approved_at timestamptz, applied_directly boolean, old_values jsonb)
language sql stable security definer set search_path to 'public' as $f$
  select h.id, h.reason, h.approved_by_name, h.requested_by_name, h.approved_at, h.applied_directly,
         jsonb_build_object('shipment', (select jsonb_object_agg(k, h.old_values -> 'shipment' -> k) from unnest(array['customer_name', 'port_of_loading', 'destination', 'mode', 'booking_type', 'commodity']) k))
    from public.ff_reuse_history h
   where h.ff_shipment_id = p_ff and h.tenant_id = public.auth_tenant_id() and not public._portal_fenced() and public.acc_gate('rb.overview.view', public.can_read_ff())
   order by h.approved_at desc $f$;
revoke all on function public.rks_previous_uses(uuid) from public, anon;
grant execute on function public.rks_previous_uses(uuid) to authenticated;

-- 3
do $p$ declare t text; begin
  foreach t in array array['quotes', 'quotations'] loop
    execute format('create policy rks_money_admin_only on public.%I as restrictive for all to authenticated using ((not public.ff_rules_tenant(tenant_id)) or public.money_visible(tenant_id)) with check ((not public.ff_rules_tenant(tenant_id)) or public.money_visible(tenant_id))', t);
  end loop;
end $p$;

-- 4
select pg_temp.swaps(3735, 'public.account_statement(uuid)', $a$or not public._kl_portal_money() then return;$a$, $b$or not public._kl_portal_money() or public.is_rks_tenant(public.auth_tenant_id()) then return;$b$);
select pg_temp.swaps(3735, 'public.rks_portal_statement(date,date)', $a$or not public.portal_role_can('accounts') then return null;$a$, $b$or not public.portal_role_can('accounts') or public.is_rks_tenant(v_t) then return null;$b$); -- the card on the portal page asks this one

-- 5
create function public._ff_discount_reference(p_ff uuid) returns numeric language sql stable security definer set search_path to 'public' as $f$
  select coalesce((select quoted_sell from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id()), public.ff_rate_card_reference(p_ff)) $f$;
revoke all on function public._ff_discount_reference(uuid) from public, anon, authenticated;
select pg_temp.swaps(3735, 'public.request_discount(uuid,numeric,text)', 'v_ref := public.ff_discount_reference(p_ff);', 'v_ref := public._ff_discount_reference(p_ff);');
insert into public._functions_before (migration, signature, body) values (3735, 'public.ff_discount_reference(uuid)', pg_get_functiondef('public.ff_discount_reference(uuid)'::regprocedure));
create or replace function public.ff_discount_reference(p_ff uuid) returns numeric language sql stable security definer set search_path to 'public' as $f$
  select public._ff_discount_reference(p_ff) where not public._portal_fenced() and (not public.ff_rules_tenant(public.auth_tenant_id()) or public.money_visible(public.auth_tenant_id())) $f$;

-- 6
select pg_temp.swaps(3735, 'public.booking_vgm_missing(uuid)', E'begin\n', E'begin\n  if public._portal_fenced() then raise exception ''Only company staff can see this.'' using errcode = ''insufficient_privilege''; end if;\n');
select pg_temp.swaps(3735, 'public.booking_reuse_blockers(uuid)', E'begin\n', E'begin\n  if public._portal_fenced() then raise exception ''Only company staff can see this.'' using errcode = ''insufficient_privilege''; end if;\n');
select pg_temp.swaps(3735, 'public.agent_rates_context(uuid)', E'begin\n', E'begin\n  if public._portal_fenced() then raise exception ''Only company staff can see this.'' using errcode = ''insufficient_privilege''; end if;\n');
select pg_temp.swaps(3735, 'public.allocate_booking_ref()', E'begin\n', E'begin\n  if public._portal_fenced() then raise exception ''Only company staff can take a booking number.'' using errcode = ''insufficient_privilege''; end if;\n');
select pg_temp.swaps(3735, 'public.kl_next_no(text)', E'begin\n', E'begin\n  if public._portal_fenced() then raise exception ''Only company staff can take a number.'' using errcode = ''insufficient_privilege''; end if;\n');
revoke execute on function public.rks_close_blockers(uuid) from authenticated;
do $p$ declare t text; begin
  foreach t in array array['doc_system_checks', 'bl_learned_blocked', 'bl_layout_hints'] loop
    execute format('create policy "not for portal logins" on public.%I as restrictive for select to authenticated using (not (select public._portal_fenced()))', t);
  end loop;
end $p$;

-- 7
select pg_temp.swaps(3735, 'public.issued_invoice_keep(uuid,text,jsonb)', E'begin\n', E'begin\n  if not (public.is_admin() or public.can(''acc.invoice.tax_invoice.use'')) then raise exception ''This invoice cannot keep a copy.'' using errcode = ''insufficient_privilege''; end if;\n');
revoke execute on function public.kl_portal_box_summary(uuid) from authenticated;
do $p$ declare t text; begin
  foreach t in array array['employee_pay', 'payroll_runs'] loop
    execute format('create policy "salaries are for Admins" on public.%I as restrictive for all to authenticated using (not public.feature_on(tenant_id, ''salary'') or public.is_rks_tenant(tenant_id) or public.is_company_admin(tenant_id)) with check (not public.feature_on(tenant_id, ''salary'') or public.is_rks_tenant(tenant_id) or public.is_company_admin(tenant_id))', t);
  end loop;
end $p$;

-- 8
do $p$ declare f text; begin
  foreach f in array array['public.office_bill_save(jsonb)', 'public.office_renewal_save(jsonb)', 'public.save_agent_rates(uuid,jsonb,text)', 'public.set_ff_container_dates(uuid,text,jsonb)'] loop
    perform pg_temp.swaps(3735, f, $a$errcode = 'serialization_failure'$a$, $b$errcode = 'restrict_violation'$b$);
  end loop;
end $p$;

insert into public._functions_before (migration, signature, body) values (3735, '(done)', 'select 1');
notify pgrst, 'reload schema';
