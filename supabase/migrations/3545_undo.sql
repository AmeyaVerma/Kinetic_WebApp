-- undo 3545: every changed function back to what 3540 to 3544 made. The list of our ports stays as a table, nobody reads it then (nothing is deleted)
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
create or replace function pg_temp.patch(f text, a text, b text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(f::regprocedure);
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'undo 3545: % has changed near: %', f, left(a, 80); end if;
  execute replace(d, a, b);
end $$;
select pg_temp.patch('public.kl_home_money(date)', $a$left join prt on prt.cur = c.cur left join loc on loc.cur = c.cur$a$, $b$left join prt on prt.cur = c.cur$b$);
select pg_temp.patch('public.kl_home_money(date)', $a$select c.cur, 9, 'Profit', coalesce(ch.sell, 0) + coalesce(loc.amt, 0)$a$, $b$select c.cur, 8, 'Profit', coalesce(ch.sell, 0)$b$);
select pg_temp.patch('public.kl_home_money(date)', $a$select c.cur, 8, 'Port charges (our containers)'$a$, $b$select c.cur, 7, 'Port charges (our containers)'$b$);
select pg_temp.patch('public.kl_home_money(date)', $a$select c.cur, 7, 'Agents'' share'$a$, $b$select c.cur, 6, 'Agents'' share'$b$);
select pg_temp.patch('public.kl_home_money(date)', $a$    union all select c.cur, 5, 'Local charges we billed at our ports, all ours', loc.amt from cur c join loc on loc.cur = c.cur and loc.amt <> 0
    union all select c.cur, 6, 'Our share of agents'' collections'$a$, $b$    union all select c.cur, 5, 'Our share of agents'' collections'$b$);
select pg_temp.patch('public.kl_home_money(date)', $a$  ), loc as (select m.cur, m.amt from public._kl_own_port_locals(v_from) m -- 3545
  ), cur as (select loc.cur from loc union select ch.cur from ch union$a$, $b$  ), cur as (select ch.cur from ch union$b$);
select pg_temp.patch('public.kl_agents_overview()', $a$from unnest(a.ports_covered) x where not public._kl_we_are_agent(x))$a$, $b$from unnest(a.ports_covered) x)$b$);
select pg_temp.patch('public.kl_portal_me()', $a$where coalesce(trim(q), '') <> '' and not public._kl_we_are_agent(q) order by$a$, $b$where coalesce(trim(q), '') <> '' order by$b$);
select pg_temp.patch('public.kl_portal_agent_ports()', $a$filter (where coalesce(trim(p), '') <> '' and not public._kl_we_are_agent(p))$a$, $b$filter (where coalesce(trim(p), '') <> '')$b$);
select pg_temp.patch('public.bk_k6_rules()', $a$    if (case when public.kl_tenant(new.tenant_id) then (select not (o.pol and o.pod) and not (not o.pol and coalesce(trim(new.origin_agent_id), '') <> '') and not (not o.pod and (new.pod_agent_id is not null or coalesce(trim(new.destination_agent_id), '') <> '')) -- 3545
              from (select public._kl_we_are_agent_on(new.tenant_id, new.pol, z.d) pol, public._kl_we_are_agent_on(new.tenant_id, new.pod, z.d) pod from (select coalesce(new.booking_date, (now() at time zone 'Asia/Kolkata')::date) d) z) o)
            else coalesce(trim(new.origin_agent_id), '') = '' and coalesce(trim(new.destination_agent_id), '') = '' and new.pod_agent_id is null end) then v_miss$a$, $b$    if coalesce(trim(new.origin_agent_id), '') = '' and coalesce(trim(new.destination_agent_id), '') = '' and new.pod_agent_id is null then v_miss$b$);
select pg_temp.patch('public.kl_booking_agent_set(uuid, uuid, text)', $a$then raise exception 'Agent not found.'; end if;
  if exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_ten and public._kl_we_are_agent_on(v_ten, case when p_end = 'POL' then b.pol else b.pod end, coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date))) then
    raise exception 'We are the agent at the % of this booking ourselves, so no outside agent goes there.', p_end; end if; -- 3545$a$, $b$then raise exception 'Agent not found.'; end if;$b$);
select pg_temp.patch('public._kl_soa_bookings(uuid, uuid)', $a$   where not public._kl_we_are_agent_on(p_ten, e.port, b.d) and ((p_agent is null and e.agent is null)
      or (p_agent is not null and e.agent = p_agent::text)) $a$, $b$   where (p_agent is null and e.agent is null)
      or (p_agent is not null and e.agent = p_agent::text)$b$);
select pg_temp.patch('public.kl_agreement_activate(uuid)', $a$raise exception 'Only a draft can be made active.'; end if;
  perform public._kl_own_port_check(v_ten, a.port, a.valid_from, (select g.valid_to from public.kl_agency_agreements g where g.id = a.id)); -- 3545$a$, $b$raise exception 'Only a draft can be made active.'; end if;$b$);
select pg_temp.patch('public.kl_agreement_save(jsonb)', $a$  perform public._kl_own_port_check(v_ten, p ->> 'port', (p ->> 'valid_from')::date, nullif(p ->> 'valid_to', '')::date); -- 3545
  if v_id is not null then
    select status$a$, $b$  if v_id is not null then
    select status$b$);
create or replace function public.kl_agreement_on(p_agent uuid, p_port text, p_on date) returns uuid
language sql stable security definer set search_path to 'public' as $$
  select a.id from public.kl_agency_agreements a
   where a.tenant_id = public.auth_tenant_id() and a.agent_id = p_agent and a.status in ('active', 'terminated')
     and lower(trim(a.port)) = lower(trim(coalesce(p_port, '')))
     and a.valid_from <= p_on and (a.valid_to is null or a.valid_to >= p_on)
   order by (a.status = 'active') desc, a.valid_from desc limit 1 $$;
drop trigger if exists kl_own_ports_audit on public.kl_own_ports;
drop function if exists public.kl_own_port_list();
drop function if exists public.kl_own_port_add(uuid, date);
drop function if exists public.kl_own_port_end(uuid, date, text);
drop function if exists public._kl_own_port_locals(date);
drop function if exists public._kl_own_port_check(uuid, text, date, date);
drop function if exists public._kl_we_are_agent(text);
drop function if exists public._kl_we_are_agent_on(uuid, text, date);
drop function if exists public._kl_own_port_is(text, text[], text);
drop function if exists public._kl_own_port_key(text);
delete from public._functions_before where migration = 3545 and signature = '(done)';
