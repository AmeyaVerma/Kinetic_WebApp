-- 4011 · Local charges per agent, Kinetic only (Siddharth, 28 Dec: "different agents will have different local charges per container type for import/export")
-- An agent has his own rates per port, export or import, and container type, kept beside the standard ones and the customers' own ones: lc_rates.agent_id.
-- The one rate finder now looks in this order: the customer's own rate, the rate of the booking's agent, the standard rate.
-- The agent of a booking: import = the agent at the POL, export = the agent at the POD; a freight job = its overseas agent. No agent = standard, as before.
-- History, start date, end date, "who has it open" and the check on the invoice work for an agent as they do for a customer.
-- RKS: refused here, and its figures stay exactly as they were. No rate is changed by this file.
-- Undo: 4011_undo.sql (stops when agent rates were saved)
do $once$ begin if exists (select 1 from public._functions_before where migration = 4011 and signature = '(done)') then raise exception '4011 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again

alter table public.lc_rates add column agent_id uuid references public.agents(id) on delete restrict;
alter table public.lc_rates add constraint lc_rates_one_owner check (party_id is null or agent_id is null);
drop index public.lc_rates_one_a_day;
create unique index lc_rates_one_a_day on public.lc_rates (tenant_id, port_id, direction, coalesce(party_id, agent_id, '00000000-0000-0000-0000-000000000000'::uuid), charge_id, valid_from) where replaced_at is null;
create index lc_rates_agent on public.lc_rates (agent_id) where agent_id is not null;

-- several changes of one function: old text, how many times it stands there, new text. p_drop: the function gets one more parameter, so the old one goes and the rights are given again.
create or replace function pg_temp.swaps(p_fn text, p_drop boolean, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> p[i + 1]::int then raise exception '4011: % is not as expected (% times) near: %', p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 2]); i := i + 3;
  end loop;
  insert into public._functions_before (migration, signature, body) values (4011, p_fn, b);
  if p_drop then execute 'drop function ' || p_fn::regprocedure; end if;
  execute d;
end $s$;

/* the agent whose rates count for a booking; nothing outside Kinetic */
create function public._lc_agent(p_ten uuid, p_ff uuid, p_booking uuid) returns uuid language sql stable security definer set search_path to 'public' as $$
  select a.id from public.agents a where a.tenant_id = p_ten and public.kl_tenant(p_ten) and a.id::text = coalesce(
    (select s.agent_ref::text from public.ff_shipments s where s.id = p_ff and s.tenant_id = p_ten),
    (select case when b.direction = 'Import' then nullif(b.origin_agent_id, '') else coalesce(b.pod_agent_id::text, nullif(b.destination_agent_id, '')) end from public.bookings b where p_ff is null and b.id = p_booking and b.tenant_id = p_ten)) $$;

select pg_temp.swaps('public._lc_resolve(uuid,uuid,uuid,text,uuid,date)', true,
  'p_date date)', '1', 'p_date date, p_agent uuid DEFAULT NULL::uuid)',
  'std_amount numeric, std_currency text)', '1', 'std_amount numeric, std_currency text, by_agent boolean)',
  'select distinct on (r.party_id, r.charge_id) r.*', '1', 'select distinct on (r.party_id, r.agent_id, r.charge_id) r.*',
  '(r.party_id is null or r.party_id = p_party)', '1', '((r.party_id is null and r.agent_id is null) or r.party_id = p_party or r.agent_id = p_agent)',
  'order by r.party_id, r.charge_id, r.valid_from desc)', '1', 'order by r.party_id, r.agent_id, r.charge_id, r.valid_from desc)',
  'select l.charge_id, l.party_id, l.per', '2', 'select l.charge_id, l.party_id, l.agent_id, l.per',
  'own as (select * from cell where party_id is not null)', '1', $n$own as (select * from cell c where c.party_id is not null or (c.agent_id is not null
    and not exists (select 1 from cell p where p.party_id is not null and p.charge_id = c.charge_id and (p.per <> c.per or p.type_id is not distinct from c.type_id))))$n$,
  'std as (select * from cell where party_id is null)', '1', 'std as (select * from cell where party_id is null and agent_id is null)',
  'l.charge_id = k.charge_id and l.party_id is null)', '1', 'l.charge_id = k.charge_id and l.party_id is null and l.agent_id is null)',
  's.amount, s.currency
    from pick k', '1', 's.amount, s.currency, k.agent_id is not null
    from pick k');

select pg_temp.swaps('public._lc_stamp(uuid,uuid,text,uuid)', true,
  'p_party uuid)', '1', 'p_party uuid, p_agent uuid DEFAULT NULL::uuid)',
  'r.party_id is not distinct from p_party', '1', 'r.party_id is not distinct from p_party and r.agent_id is not distinct from p_agent');

select pg_temp.swaps('public.lc_sheet(uuid,text,date,uuid)', true,
  'p_party uuid DEFAULT NULL::uuid)', '1', 'p_party uuid DEFAULT NULL::uuid, p_agent uuid DEFAULT NULL::uuid)',
  'v_cust jsonb;', '1', 'v_cust jsonb; v_agents jsonb;',
  $o$raise exception 'That customer does not exist.' using errcode = 'no_data_found'; end if;$o$, '1', $n$raise exception 'That customer does not exist.' using errcode = 'no_data_found'; end if;
  if p_agent is not null and (p_party is not null or not public.kl_tenant(v_ten) or not exists (select 1 from public.agents where id = p_agent and tenant_id = v_ten)) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;$n$,
  'null, v_day)', '2', 'null, v_day, p_agent)',
  'r.party_id is not distinct from p_party', '2', 'r.party_id is not distinct from p_party and r.agent_id is not distinct from p_agent',
  '(r.party_id is null or r.party_id = p_party)', '1', '((r.party_id is null and r.agent_id is null) or r.party_id = p_party or r.agent_id = p_agent)',
  '  if p_party is null then', '1', $n$  if p_party is null and p_agent is null and public.kl_tenant(v_ten) then
    select coalesce(jsonb_agg(jsonb_build_object('agent_id', q.agent_id, 'name', q.nm, 'charges', q.ch, 'from', q.f, 'to', q.t, 'later', q.later) order by q.nm), '[]') into v_agents from (
      select r.agent_id, g.name nm, string_agg(distinct coalesce(i.name, c.name), ', ') ch, min(r.valid_from) f, max(r.valid_to) t, bool_and(r.valid_from > v_day) later
        from (select distinct on (a.agent_id, a.charge_id) a.* from public.lc_rates a where a.tenant_id = v_ten and a.port_id = p_port and a.direction = p_dir and a.agent_id is not null and a.replaced_at is null and (a.valid_to is null or a.valid_to >= v_day)
               order by a.agent_id, a.charge_id, a.valid_from <= v_day desc, case when a.valid_from <= v_day then a.valid_from end desc, a.valid_from) r
        join public.agents g on g.id = r.agent_id join public.lc_charges c on c.id = r.charge_id left join public.invoice_items i on i.id = public._lc_item(v_ten, c.item_id, c.name)
       where not r.removed group by r.agent_id, g.name) q;
  end if;
  if p_party is null and p_agent is null then$n$,
  $o$'customers', coalesce(v_cust, '[]'),$o$, '1', $n$'customers', coalesce(v_cust, '[]'), 'agents', coalesce(v_agents, '[]'),$n$,
  '_lc_stamp(v_ten, p_port, p_dir, p_party)', '1', '_lc_stamp(v_ten, p_port, p_dir, p_party, p_agent)');

select pg_temp.swaps('public.lc_save(jsonb)', false,
  $o$v_party uuid := nullif(p ->> 'party_id', '')::uuid;$o$, '1', $n$v_party uuid := nullif(p ->> 'party_id', '')::uuid; v_agent uuid := nullif(p ->> 'agent_id', '')::uuid; v_own uuid := coalesce(v_party, v_agent);$n$,
  'v_party is not null', '2', 'v_own is not null',
  'v_party is null', '3', 'v_own is null',
  'if v_own is not null and not exists (select 1 from public.parties', '1', $n$if v_agent is not null and (v_party is not null or not public.kl_tenant(v_ten) or not exists (select 1 from public.agents where id = v_agent and tenant_id = v_ten)) then
    raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  if v_party is not null and not exists (select 1 from public.parties$n$,
  $o$An end date is for a customer''s own rates.$o$, '1', $n$An end date is for the own rates of a customer or an agent.$n$,
  $o$coalesce(v_party::text, '')$o$, '1', $n$coalesce(v_own::text, '')$n$,
  '_lc_stamp(v_ten, v_port, v_dir, v_party)', '1', '_lc_stamp(v_ten, v_port, v_dir, v_party, v_agent)',
  'x.party_id is not distinct from v_party', '4', 'x.party_id is not distinct from v_party and x.agent_id is not distinct from v_agent',
  '(tenant_id, port_id, direction, party_id, charge_id,', '1', '(tenant_id, port_id, direction, party_id, agent_id, charge_id,',
  'values (v_ten, v_port, v_dir, v_party, v_ch,', '1', 'values (v_ten, v_port, v_dir, v_party, v_agent, v_ch,');

select pg_temp.swaps('public.lc_history(uuid,text,uuid)', true,
  'p_party uuid DEFAULT NULL::uuid)', '1', 'p_party uuid DEFAULT NULL::uuid, p_agent uuid DEFAULT NULL::uuid)',
  'r.party_id is not distinct from p_party', '1', 'r.party_id is not distinct from p_party and r.agent_id is not distinct from p_agent');

select pg_temp.swaps('public.lc_ports_list()', false,
  'z.party_id is null', '1', 'z.party_id is null and z.agent_id is null');

-- the agreement is compared with that agent's own rate when he has one
select pg_temp.swaps('public.lc_agreement_diffs(uuid,text,date)', false,
  'null, v_day)', '1', 'null, v_day, a.agent_id)');

select pg_temp.swaps('public._lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', false,
  'v_doc boolean;', '1', 'v_doc boolean; v_agent uuid := public._lc_agent(p_ten, p_ff, p_booking);',
  'null, f.day)', '2', 'null, f.day, v_agent)',
  $o$'agreed', c.amount, 'own', c.own)$o$, '1', $n$'agreed', c.amount, 'own', c.own, 'agent', c.by_agent)$n$);

select pg_temp.swaps('public.lc_for_invoice(uuid,uuid,uuid,date,uuid,jsonb)', false,
  'v_uom text;', '1', 'v_uom text; v_agent uuid := public._lc_agent(v_ten, p_ff, p_booking); v_name text;',
  'null, f.day)', '1', 'null, f.day, v_agent)',
  'b.type_id, f.day)', '1', 'b.type_id, f.day, v_agent)',
  $o$'own', v_cell.own,$o$, '1', $n$'own', v_cell.own, 'agent', v_cell.by_agent,$n$,
  '  if not v_any then', '1', $n$  -- whose rates these are, said once; and when agents have rates here but the booking names no agent
  if v_agent is not null and exists (select 1 from jsonb_array_elements(v_lines) z where (z ->> 'agent')::boolean) then
    select g.name into v_name from public.agents g where g.id = v_agent; v_notes := v_notes || format('Rates of agent %s used.', v_name);
  elsif v_agent is null and exists (select 1 from public.lc_rates q where q.tenant_id = v_ten and q.port_id = f.port_id and q.direction = f.dir and q.agent_id is not null and q.replaced_at is null and not q.removed) then
    v_notes := v_notes || 'The booking has no agent, so no agent rates are used. Set the agent on the booking if it has one.'::text; end if;
  if not v_any then$n$,
  'Agreed as free for this customer:', '1', 'Agreed as free:');

/* one agent: his name and where he has own rates */
create function public.lc_agent(p_agent uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_view(); a public.agents%rowtype;
begin
  select * into a from public.agents where id = p_agent and tenant_id = v_ten and public.kl_tenant(v_ten);
  if not found then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  return jsonb_build_object('id', a.id, 'name', a.name, 'own', (select coalesce(jsonb_agg(distinct jsonb_build_object('port_id', r.port_id, 'dir', r.direction)), '[]') from public.lc_rates r
     where r.tenant_id = v_ten and r.agent_id = p_agent and r.replaced_at is null and not r.removed and (r.valid_to is null or r.valid_to >= (now() at time zone 'Asia/Kolkata')::date)));
end $$;

do $g$ declare f text; begin
  foreach f in array array['_lc_agent(uuid,uuid,uuid)', '_lc_resolve(uuid,uuid,uuid,text,uuid,date,uuid)', '_lc_stamp(uuid,uuid,text,uuid,uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; execute 'grant execute on function public.' || f || ' to service_role'; end loop;
  foreach f in array array['lc_sheet(uuid,text,date,uuid,uuid)', 'lc_history(uuid,text,uuid,uuid)', 'lc_agent(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated, service_role'; end loop;
end $g$;
insert into public._functions_before (migration, signature, body) values (4011, '(done)', 'select 1');
notify pgrst, 'reload schema';
