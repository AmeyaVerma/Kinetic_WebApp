-- A second run stops here and changes nothing; 3649_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3649 and signature = '(done)') then raise exception '3649 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3649 The agent SOA sheet for Kinetic freight (B8), by the switch freight_soa: one agent, one month of booking dates, summary and detailed sheet, credits, net, two copies,
--   and the debit note for the rebates. The same functions as RKS, opened by one named test, _soa_sheet(tenant). RKS gets what it got; Fedrex keeps the old page.
--   Kinetic's debit notes have their own series (KRB). NVOCC agents keep their own settlement (/soa/nvocc). An agent at one of our own ports never gets a sheet: there we are the agent.
--   Admins only, as at RKS: staff are refused by the database.
create or replace function pg_temp.swap(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int; i int; -- pairs: the text as it stands (exactly once), the text in its place
begin
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  for i in 1 .. array_length(p, 1) / 2 loop
    n := (length(d) - length(replace(d, p[2 * i - 1], ''))) / length(p[2 * i - 1]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[2 * i - 1], 80); end if;
    d := replace(d, p[2 * i - 1], p[2 * i]);
  end loop;
  execute d;
end $s$;

create function public._soa_sheet(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$ select public.is_rks_tenant(p_tenant) or public.kl_tenant(p_tenant) and public.feature_on(p_tenant, 'freight_soa') $f$;
-- an agent whose place is one of our own ports (Kinetic only; RKS has none)
create function public._soa_own_port_agent(p_tenant uuid, p_agent uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select not public.is_rks_tenant(p_tenant) and exists (select 1 from public.agents a cross join lateral unnest(coalesce(a.ports_covered, '{}') || array[a.city]) p where a.id = p_agent and a.tenant_id = p_tenant and coalesce(trim(p), '') <> ''
    having bool_and(public._kl_we_are_agent_on(p_tenant, p, (now() at time zone 'Asia/Kolkata')::date))) $f$;
revoke all on function public._soa_sheet(uuid), public._soa_own_port_agent(uuid, uuid) from public, anon, authenticated;

select pg_temp.swap(3649, 'public._rks_soa_admin()', $a$if not public.is_rks_tenant(v_t) then raise exception 'This SOA sheet is for RKS.'$a$, $b$if not public._soa_sheet(v_t) then raise exception 'This SOA sheet is for RKS.'$b$);
select pg_temp.swap(3649, 'public._soa_own_net(uuid)', $a$public.is_rks_tenant(m.tenant_id)$a$, $b$public._soa_sheet(m.tenant_id)$b$);
select pg_temp.swap(3649, 'public._soa_settle_rows(uuid)', $a$public.is_rks_tenant(p_ten)$a$, $b$public._soa_sheet(p_ten)$b$);
select pg_temp.swap(3649, 'public._soa_undo_forward(uuid)', $a$public.is_rks_tenant((select tenant_id from public.soa_months where id = p_month))$a$, $b$public._soa_sheet((select tenant_id from public.soa_months where id = p_month))$b$);
select pg_temp.swap(3649, 'public.soa_chain(uuid,date)', $a$public.is_rks_tenant(v_ten)$a$, $b$public._soa_sheet(v_ten)$b$);
select pg_temp.swap(3649, 'public.soa_complete(uuid)', $a$public.is_rks_tenant(m.tenant_id)$a$, $b$public._soa_sheet(m.tenant_id)$b$);
select pg_temp.swap(3649, 'public.soa_finalise(uuid,boolean)', $a$public.is_rks_tenant(m.tenant_id)$a$, $b$public._soa_sheet(m.tenant_id)$b$);
select pg_temp.swap(3649, 'public.soa_reopen(uuid,text)', $a$public.is_rks_tenant(m.tenant_id)$a$, $b$public._soa_sheet(m.tenant_id)$b$);
select pg_temp.swap(3649, 'public.soa_admin(text)', $a$public.is_rks_tenant(public.auth_tenant_id())$a$, $b$public._soa_sheet(public.auth_tenant_id())$b$);
select pg_temp.swap(3649, 'public.agent_soa_month(uuid,date)', $a$public.is_rks_tenant(v_t)$a$, $b$public._soa_sheet(v_t)$b$);
select pg_temp.swap(3649, 'public.guard_rks_rebate_line()', $a$public.is_rks_tenant(i.tenant_id)$a$, $b$public._soa_sheet(i.tenant_id)$b$);
select pg_temp.swap(3649, 'public.soa_open(uuid,date)', $a$    if public.is_rks_tenant(v_ten) then$a$, $b$    if public._soa_sheet(v_ten) then$b$, $a$and not public.is_rks_tenant(v_ten);$a$, $b$and not public._soa_sheet(v_ten);$b$,
  $a$  select id into v_id from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month = v_m;$a$, $b$  if public._soa_own_port_agent(v_ten, p_agent) then raise exception 'This agent is at one of our own ports. We are the agent there, so there is no SOA.' using errcode = 'restrict_violation'; end if; -- 3649
  select id into v_id from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month = v_m;$b$);
select pg_temp.swap(3649, 'public.rks_soa_sheet(uuid,date)', $a$  select * into m from public.soa_months$a$, $b$  if public._soa_own_port_agent(v_t, p_agent) then raise exception 'This agent is at one of our own ports. We are the agent there, so there is no SOA.' using errcode = 'restrict_violation'; end if; -- 3649
  select * into m from public.soa_months$b$);
select pg_temp.swap(3649, 'public._rks_soa_bookings(uuid)', $a$   where s.tenant_id = p_tenant and s.agent_ref is not null$a$, $b$   where s.tenant_id = p_tenant and s.agent_ref is not null and (public.is_rks_tenant(p_tenant) or not public._soa_own_port_agent(p_tenant, s.agent_ref))$b$);
select pg_temp.swap(3649, 'public.rks_soa_raise_rebate_invoice(uuid)', $a$public.next_document_number('rks_rebate', public.fy_code());
  v_no := 'RB' || public.fy_code()$a$, $b$public.next_document_number(case when public.is_rks_tenant(v_t) then 'rks_rebate' else 'kl_rebate' end, public.fy_code());
  v_no := case when public.is_rks_tenant(v_t) then 'RB' else 'KRB' end || public.fy_code()$b$);

insert into public._functions_before (migration, signature, body) values (3649, '(done)', 'select 1');
notify pgrst, 'reload schema';
