-- A second run stops here and changes nothing; 3545_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3545 and signature = '(done)') then raise exception '3545 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3545 · Kinetic: "Ports where we are the agent" (owner, 26 Dec 2026: "we will be the agent at nhava sheva and mundra always")
--
-- What: * one list of ports where Kinetic itself is the agent, filled with Nhava Sheva and Mundra (always). An Admin can add a port from the port master from a date, or
--         end one with a reason. Nothing is deleted: who added and who ended it, and when, stays;
--       * one question for every package: _kl_we_are_agent(port) = are we the agent there today? _kl_we_are_agent_on(company, port, day) asks it for a day.
--         It reads the port as the bookings write it: "NHAVA SHEVA", "Jawaharlal Nehru (Nhava Sheva)", "JNPT", "INNSA", "MUNDRA PORT SEZ";
--       * at those ports nobody outside gets an agreement, an SOA line, a commission or a share, is asked for, or can be put on the booking as the agent;
--         an outside agent does not see our containers there on the portal;
--       * an import has the agent at the POL, an export the one at the POD, a cross trade one at each end, each by his own agreement (3541);
--       * what we bill for local charges is our own income, the "agent's" share with it: the month's money of the NVOCC reports counts it (it was left out: Sell is
--         ocean freight only). The port's share stands there as the port invoices we pay (3543). Detention, damage and repairs have their own lines and are not in it.
-- The day that counts is the booking date, as everywhere in the agent SOA. The list goes by company: another company has no rows, so the answer there is always no.
-- Rights: Admins of Kinetic change it; staff can read the list. RKS and Fedrex: nothing changes.
-- Undo: 3545_undo.sql

create table if not exists public.kl_own_ports (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id),
  port_id       uuid references public.sea_ports(id) on delete set null,
  name          text not null check (trim(name) <> ''),
  code          text,
  spellings     text[] not null check (cardinality(spellings) > 0),  -- how the port is written, see _kl_own_port_key
  from_date     date,                                                 -- empty: always
  to_date       date,                                                 -- the last day; before from_date = taken off as if never added
  added_by_name text, added_at timestamptz not null default now(),
  ended_by_name text, ended_at timestamptz, end_reason text
);
create index if not exists kl_own_ports_tenant on public.kl_own_ports (tenant_id);
alter table public.kl_own_ports enable row level security;  -- no policy: only the functions below read and write it
revoke all on public.kl_own_ports from public, anon, authenticated;
drop trigger if exists kl_own_ports_audit on public.kl_own_ports;
create trigger kl_own_ports_audit after insert or update or delete on public.kl_own_ports for each row execute function public.audit_row_change();

-- (kbox 3571 has a _kl_port_key of its own, with another rule)
-- a port name for comparing: small letters, no signs, no "Port of" in front. The same rule is in src/lib/klOwnPorts.ts
create or replace function public._kl_own_port_key(p_port text) returns text
language sql immutable set search_path to 'public' as $$
  select regexp_replace(trim(regexp_replace(lower(coalesce(p_port, '')), '[^a-z0-9]+', ' ', 'g')), '^port of ', '') $$;
-- the text starts with one of the spellings as whole words, or has the port code in it ("NHAVA SHEVA (INNSA)", "INNSA1")
create or replace function public._kl_own_port_is(p_port text, p_spellings text[], p_code text) returns boolean
language sql immutable set search_path to 'public' as $$
  select coalesce(exists (select 1 from unnest(p_spellings) s where s <> '' and starts_with(k.v || ' ', s || ' '))
      or (coalesce(p_code, '') <> '' and (strpos(' ' || k.v || ' ', ' ' || lower(p_code) || ' ') > 0 or strpos(' ' || k.v || ' ', ' ' || lower(p_code) || '1 ') > 0)), false) from (select public._kl_own_port_key(p_port) v) k $$;
revoke all on function public._kl_own_port_key(text) from public, anon, authenticated;
revoke all on function public._kl_own_port_is(text, text[], text) from public, anon, authenticated;

create or replace function public._kl_we_are_agent_on(p_tenant uuid, p_port text, p_on date) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(trim(p_port), '') <> '' and exists (select 1 from public.kl_own_ports o where o.tenant_id = p_tenant
     and (o.from_date is null or o.from_date <= p_on) and (o.to_date is null or o.to_date >= p_on) and public._kl_own_port_is(p_port, o.spellings, o.code)) $$;
revoke all on function public._kl_we_are_agent_on(uuid, text, date) from public, anon, authenticated;

create or replace function public._kl_we_are_agent(p_port text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public._kl_we_are_agent_on(public.auth_tenant_id(), p_port, (now() at time zone 'Asia/Kolkata')::date) $$;
revoke all on function public._kl_we_are_agent(text) from public, anon, authenticated;
comment on function public._kl_we_are_agent(text) is '3545: is this company itself the agent at the port today (Kinetic: Nhava Sheva, Mundra and what an Admin added)? Always no for a company without such a list. For a day or without a signed-in person: _kl_we_are_agent_on';

insert into public.kl_own_ports (tenant_id, port_id, name, code, spellings, added_by_name)
select t.id, (select p.id from public.sea_ports p where p.tenant_id = t.id and upper(p.code) = v.code limit 1), v.name, v.code, v.sp, 'the owner''s rule'
  from public.tenants t cross join (values
    ('Nhava Sheva', 'INNSA', array['nhava sheva', 'nhavasheva', 'nava sheva', 'nhava', 'jawaharlal nehru', 'jnpt', 'jnpa', 'nsa', 'injnp']),
    ('Mundra', 'INMUN', array['mundra', 'adani mundra'])) v(name, code, sp)
 where public.kl_tenant(t.id) and not exists (select 1 from public.kl_own_ports o where o.tenant_id = t.id and o.code = v.code);

-- ── the setting ────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.kl_own_port_list() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.kl_on() or not public.is_staff() then return '[]'::jsonb; end if;  -- other companies and the portal have no such list
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'port_id', o.port_id, 'name', o.name, 'code', o.code, 'spellings', o.spellings, 'from', o.from_date, 'to', o.to_date,
           'live', (o.from_date is null or o.from_date <= v_day) and (o.to_date is null or o.to_date >= v_day), 'added_by', o.added_by_name, 'added_at', o.added_at,
           'ended_by', o.ended_by_name, 'ended_at', o.ended_at, 'reason', o.end_reason) order by o.to_date nulls first, o.added_at, o.name) from public.kl_own_ports o where o.tenant_id = v_ten), '[]'::jsonb);
end $$;

-- p_from empty = always
create or replace function public.kl_own_port_add(p_port uuid, p_from date default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); p record; v_sp text[]; v_id uuid; v_who text;
begin
  perform pg_advisory_xact_lock(hashtext('kl_own_ports:' || v_ten));
  select x.id, trim(x.name) as name, upper(nullif(trim(x.code), '')) as code, x.pending_by into p from public.sea_ports x where x.id = p_port and x.tenant_id = v_ten;
  if not found then raise exception 'Choose a port from the port master.'; end if;
  if p.pending_by is not null then raise exception '% still waits for approval in the port master.', p.name; end if;
  -- "Jawaharlal Nehru (Nhava Sheva)" is written either way
  select array_agg(distinct k) into v_sp from (select public._kl_own_port_key(z) k from regexp_split_to_table(p.name, '[()]') z union select public._kl_own_port_key(p.name)) q where k <> '';
  if v_sp is null then raise exception 'This port has no name in the port master.'; end if;
  if exists (select 1 from public.kl_own_ports o where o.tenant_id = v_ten and (o.to_date is null or o.to_date >= greatest(o.from_date, coalesce(p_from, '-infinity'::date)))
              and (o.port_id = p.id or public._kl_own_port_is(p.name, o.spellings, o.code))) then raise exception '% is on the list already.', p.name; end if;
  select string_agg(distinct g.ref || ' (' || a.name || ')', ', ') into v_who from public.kl_agency_agreements g join public.agents a on a.id = g.agent_id
   where g.tenant_id = v_ten and (g.status = 'active' or (g.status = 'terminated' and g.valid_to is not null)) and public._kl_own_port_is(g.port, v_sp, p.code) and (g.valid_to is null or g.valid_to >= coalesce(p_from, '-infinity'::date));
  if v_who is not null then raise exception 'An outside agent has an agreement at % in that time: %. End it before the day we take over.', p.name, v_who; end if;
  insert into public.kl_own_ports (tenant_id, port_id, name, code, spellings, from_date, added_by_name)
  values (v_ten, p.id, p.name, p.code, v_sp, p_from, (select x.name from public.profiles x where x.id = auth.uid())) returning id into v_id;
  return v_id;
end $$;

create or replace function public.kl_own_port_end(p_id uuid, p_on date, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); o record;
begin
  perform pg_advisory_xact_lock(hashtext('kl_own_ports:' || v_ten));
  select * into o from public.kl_own_ports where id = p_id and tenant_id = v_ten for update;
  if not found then raise exception 'That port is not on the list.'; end if;
  if o.ended_at is not null then raise exception '% has an end date already.', o.name; end if;
  if p_on is null then raise exception 'Type the last day we are the agent at %.', o.name; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason.'; end if;
  update public.kl_own_ports set to_date = p_on, ended_at = now(), end_reason = left(trim(p_reason), 300), ended_by_name = (select x.name from public.profiles x where x.id = auth.uid()) where id = o.id;
end $$;

-- ── agreements: never with an outside agent at one of these ports ──────────────────────────────────────────────────────────
create or replace function public._kl_own_port_check(p_ten uuid, p_port text, p_from date, p_to date) returns void
language plpgsql stable security definer set search_path to 'public' as $$
declare o record;
begin
  select * into o from public.kl_own_ports x where x.tenant_id = p_ten and public._kl_own_port_is(p_port, x.spellings, x.code)
     and coalesce(x.to_date, 'infinity') >= greatest(p_from, coalesce(x.from_date, '-infinity')) and coalesce(x.from_date, '-infinity') <= coalesce(p_to, 'infinity') limit 1;
  if found then raise exception 'We are the agent at % ourselves%, so there is no agreement with an outside agent there. The list is in Settings, Company: Ports where we are the agent.', o.name,
    case when o.from_date is null and o.to_date is null then '' else concat(case when o.from_date is not null then ' from ' || to_char(o.from_date, 'DD/MM/YYYY') end, case when o.to_date is not null then ' until ' || to_char(o.to_date, 'DD/MM/YYYY') end) end; end if;
end $$;
revoke all on function public._kl_own_port_check(uuid, text, date, date) from public, anon, authenticated;

create or replace function public.kl_agreement_on(p_agent uuid, p_port text, p_on date) returns uuid
language sql stable security definer set search_path to 'public' as $$
  select a.id from public.kl_agency_agreements a
   where a.tenant_id = public.auth_tenant_id() and a.agent_id = p_agent and a.status in ('active', 'terminated')
     and lower(trim(a.port)) = lower(trim(coalesce(p_port, '')))
     and a.valid_from <= p_on and (a.valid_to is null or a.valid_to >= p_on)
     and not public._kl_we_are_agent_on(a.tenant_id, p_port, p_on) -- 3545
   order by (a.status = 'active') desc, a.valid_from desc limit 1 $$;

-- ── small changes inside functions that stand already: each text has to be there exactly once ──────────────────────────────
create or replace function pg_temp.patch(f text, a text, b text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(f::regprocedure);
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '3545: % has changed near: %', f, left(a, 80); end if;
  execute replace(d, a, b);
end $$;

select pg_temp.patch('public.kl_agreement_save(jsonb)', $a$  if v_id is not null then
    select status$a$, $b$  perform public._kl_own_port_check(v_ten, p ->> 'port', (p ->> 'valid_from')::date, nullif(p ->> 'valid_to', '')::date); -- 3545
  if v_id is not null then
    select status$b$);
-- a draft typed before the port came on the list
select pg_temp.patch('public.kl_agreement_activate(uuid)', $a$raise exception 'Only a draft can be made active.'; end if;$a$, $b$raise exception 'Only a draft can be made active.'; end if;
  perform public._kl_own_port_check(v_ten, a.port, a.valid_from, (select g.valid_to from public.kl_agency_agreements g where g.id = a.id)); -- 3545$b$);

-- the SOA looks only at the ends of a booking where we are not the agent ourselves
select pg_temp.patch('public._kl_soa_bookings(uuid, uuid)', $a$   where (p_agent is null and e.agent is null)
      or (p_agent is not null and e.agent = p_agent::text)$a$,
$b$   where not public._kl_we_are_agent_on(p_ten, e.port, b.d) and ((p_agent is null and e.agent is null)
      or (p_agent is not null and e.agent = p_agent::text)) $b$); -- 3545
select pg_temp.patch('public.kl_booking_agent_set(uuid, uuid, text)', $a$then raise exception 'Agent not found.'; end if;$a$, $b$then raise exception 'Agent not found.'; end if;
  if exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_ten and public._kl_we_are_agent_on(v_ten, case when p_end = 'POL' then b.pol else b.pod end, coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date))) then
    raise exception 'We are the agent at the % of this booking ourselves, so no outside agent goes there.', p_end; end if; -- 3545$b$);

-- confirming a booking asks for the agent at an end where we are not the agent; RKS and Fedrex as before
select pg_temp.patch('public.bk_k6_rules()', $a$    if coalesce(trim(new.origin_agent_id), '') = '' and coalesce(trim(new.destination_agent_id), '') = '' and new.pod_agent_id is null then v_miss$a$,
$b$    if (case when public.kl_tenant(new.tenant_id) then (select not (o.pol and o.pod) and not (not o.pol and coalesce(trim(new.origin_agent_id), '') <> '') and not (not o.pod and (new.pod_agent_id is not null or coalesce(trim(new.destination_agent_id), '') <> '')) -- 3545
              from (select public._kl_we_are_agent_on(new.tenant_id, new.pol, z.d) pol, public._kl_we_are_agent_on(new.tenant_id, new.pod, z.d) pod from (select coalesce(new.booking_date, (now() at time zone 'Asia/Kolkata')::date) d) z) o)
            else coalesce(trim(new.origin_agent_id), '') = '' and coalesce(trim(new.destination_agent_id), '') = '' and new.pod_agent_id is null end) then v_miss$b$);

-- the portal and the Agents list: a port of ours is nobody else's, whatever an agent's page says he covers
select pg_temp.patch('public.kl_portal_agent_ports()', $a$filter (where coalesce(trim(p), '') <> '')$a$, $b$filter (where coalesce(trim(p), '') <> '' and not public._kl_we_are_agent(p))$b$);
select pg_temp.patch('public.kl_portal_me()', $a$where coalesce(trim(q), '') <> '' order by$a$, $b$where coalesce(trim(q), '') <> '' and not public._kl_we_are_agent(q) order by$b$);
select pg_temp.patch('public.kl_agents_overview()', $a$from unnest(a.ports_covered) x)$a$, $b$from unnest(a.ports_covered) x where not public._kl_we_are_agent(x))$b$);

-- ── the month's money: the local charges we bill are ours, the agent's share with them ─────────────────────────────────────
-- Lines before tax, in rupees, of the sales invoices on bookings that sail in the month and have one of our ports at an end. Ocean freight is in "Sell" already, and so is
-- a line that stands on the booking's rates under the same name. An invoice counts as everywhere (_invoice_live_sale; the invoices brought in from before count too, D3);
-- a credit note counts, below zero, once it is issued.
create or replace function public._kl_own_port_locals(p_from date) returns table (cur text, amt numeric)
language sql stable security definer set search_path to 'public' as $$
  select 'INR'::text, sum(case when i.doc_kind = 'Credit Note' then -1 else 1 end * abs(coalesce(l.taxable_amount + l.non_taxable_amount, l.inr_amount, 0)))
    from public.bookings b join public.invoices i on i.booking_id = b.id and i.tenant_id = b.tenant_id join public.invoice_lines l on l.invoice_id = i.id
   where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
     and b.etd >= p_from and b.etd < p_from + interval '1 month'
     and exists (select 1 from (values (b.pol), (b.pod)) e(port) where public._kl_we_are_agent_on(b.tenant_id, e.port, coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date)))
     and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and not coalesce(i.is_test, false)
     and case when i.made_in_erp then public._invoice_live_sale(i) or (i.doc_kind in ('Credit Note', 'Debit Note') and i.locked_at is not null) else i.doc_kind in ('Tax Invoice', 'Credit Note', 'Debit Note') end
     and coalesce(l.particulars, '') !~* '((ocean|sea) ?freight|detention|demurrage|damage|repair)'
     and not exists (select 1 from public.booking_charges c where c.booking_id = b.id and c.type = 'sell' and (c.id::text = l.charge_line_id or lower(trim(c.charge_name)) = lower(trim(l.particulars))))
  having count(*) > 0 $$;
revoke all on function public._kl_own_port_locals(date) from public, anon, authenticated;

select pg_temp.patch('public.kl_home_money(date)', $a$  ), cur as (select ch.cur from ch union$a$, $b$  ), loc as (select m.cur, m.amt from public._kl_own_port_locals(v_from) m -- 3545
  ), cur as (select loc.cur from loc union select ch.cur from ch union$b$);
select pg_temp.patch('public.kl_home_money(date)', $a$    union all select c.cur, 5, 'Our share of agents'' collections'$a$, $b$    union all select c.cur, 5, 'Local charges we billed at our ports, all ours', loc.amt from cur c join loc on loc.cur = c.cur and loc.amt <> 0
    union all select c.cur, 6, 'Our share of agents'' collections'$b$);
select pg_temp.patch('public.kl_home_money(date)', $a$select c.cur, 6, 'Agents'' share'$a$, $b$select c.cur, 7, 'Agents'' share'$b$);
select pg_temp.patch('public.kl_home_money(date)', $a$select c.cur, 7, 'Port charges (our containers)'$a$, $b$select c.cur, 8, 'Port charges (our containers)'$b$);
select pg_temp.patch('public.kl_home_money(date)', $a$select c.cur, 8, 'Profit', coalesce(ch.sell, 0)$a$, $b$select c.cur, 9, 'Profit', coalesce(ch.sell, 0) + coalesce(loc.amt, 0)$b$);
select pg_temp.patch('public.kl_home_money(date)', $a$left join prt on prt.cur = c.cur$a$, $b$left join prt on prt.cur = c.cur left join loc on loc.cur = c.cur$b$);

do $$ declare f text; begin
  foreach f in array array['kl_own_port_list()', 'kl_own_port_add(uuid, date)', 'kl_own_port_end(uuid, date, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

insert into public._functions_before (migration, signature, body) values (3545, '(done)', 'select 1');
