-- A second run stops here and changes nothing; 3541_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3541 and signature = '(done)') then raise exception '3541 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3541 · Kinetic NVOCC agent SOA worked out from the agreement, with the balance carried on (kagree b; D1, D6)
--
-- Rules (owner, 25 and 26 Dec 2026):
--   * a booking belongs to the month of its BOOKING DATE, the same rule as the RKS SOA; the agreement valid on that date counts, so an old month keeps
--     the old agreement;
--   * the agent of an Import is the one at the POL (Origin agent on the booking); of an Export the one at the POD (Destination agent). When a booking
--     has an agent at both ends, each has its own lines;
--   * freight collected by the agent: Import Prepaid at the POL, Export Collect at the POD. Export Prepaid and Import Collect are raised here, so nothing
--     is due for the freight;
--   * local charges: from the agreement, for exports and imports on their own. What the agent collects is split into our share (due to us), the agent's
--     share and the port's share. For what WE collect, the agent is due his share and the port's (he pays the port at his end);
--   * another currency than the statement's: worked out with the rate typed on the statement; red until it is typed. Nothing is billed at zero;
--   * a booking whose agent, date or terms change moves by itself between statements that are not sent; one that stands on a sent statement is named, not billed again;
--   * a booking typed after its month was sent goes into the next open statement of the agent;
--   * the statements of an agent are sent and finalised in order of month. What is not settled is carried into the next one, and a statement closes only
--     when its balance is settled. One payment settles the oldest month first; what we owe the agent is set off against what he owes us;
--   * an agent with last month's SOA not settled: a red note for Admins only, nothing is stopped.
-- Rights: Admins of Kinetic only, as before. The agent's portal reads the same statement (its own only).
-- All kl_settlement tables are empty on 25 Dec 2026. RKS and Fedrex: nothing changes.
-- Undo: 3541_undo.sql

alter table public.kl_settlements
  add column if not exists fx jsonb not null default '{}'::jsonb,        -- {"AED": 3.6725}: how much of it makes 1 of the statement's currency
  add column if not exists brought jsonb;                                -- the earlier balances as they stood when this one was finalised
alter table public.kl_settlement_lines
  add column if not exists charge text,
  add column if not exists agent_share numeric,
  add column if not exists port_share numeric,
  add column if not exists src_currency text,
  add column if not exists src_amount numeric,
  add column if not exists needs_rate text,
  add column if not exists edited boolean not null default false;

create table if not exists public.kl_settlement_payments (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id),
  settlement_id  uuid not null references public.kl_settlements(id) on delete restrict,  -- the month it settles
  recorded_on    uuid not null references public.kl_settlements(id) on delete restrict,  -- the statement it was typed on
  group_id       uuid not null,                                                           -- one payment can settle several months
  amount         numeric not null,                                                        -- as the balance: above 0 = the agent paid, below 0 = we paid
  paid_total     numeric not null,                                                        -- the whole payment, as typed
  paid_on        date not null,
  ref            text,
  by_name        text,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  removed_at     timestamptz,
  removed_by     text,
  remove_reason  text
);
create index if not exists kl_settlement_payments_s on public.kl_settlement_payments (settlement_id) where removed_at is null;
create index if not exists kl_settlement_payments_g on public.kl_settlement_payments (group_id);
alter table public.kl_settlement_payments enable row level security;
revoke all on public.kl_settlement_payments from public, anon, authenticated;
grant select on public.kl_settlement_payments to authenticated;
drop policy if exists "kl settlement payments admin read" on public.kl_settlement_payments;
create policy "kl settlement payments admin read" on public.kl_settlement_payments for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()));

do $$ declare t text; begin
  foreach t in array array['kl_settlements', 'kl_settlement_payments'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
  end loop;
end $$;
-- lines: only what a person changed is worth a history; the rest is worked out again at every look
drop trigger if exists kl_settlement_lines_audit on public.kl_settlement_lines;
create trigger kl_settlement_lines_audit after update on public.kl_settlement_lines for each row
  when (old.agent_collected is distinct from new.agent_collected or old.kinetic_due is distinct from new.kinetic_due or old.agent_due is distinct from new.agent_due
        or old.removed is distinct from new.removed or old.agent_says is distinct from new.agent_says) execute function public.audit_row_change();

-- the three shares of a corrected line always make what was collected
create or replace function public.tg_kl_settlement_line_shares() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if new.agent_collected is null then new.agent_share := null; new.port_share := null; return new; end if;
  new.port_share := least(greatest(coalesce(new.port_share, 0), 0), greatest(new.agent_collected - coalesce(new.kinetic_due, 0), 0));
  new.agent_share := round(new.agent_collected - coalesce(new.kinetic_due, 0) - new.port_share, 2);
  return new;
end $$;
revoke all on function public.tg_kl_settlement_line_shares() from public, anon, authenticated;
drop trigger if exists kl_settlement_line_shares on public.kl_settlement_lines;
create trigger kl_settlement_line_shares before insert or update of agent_collected, kinetic_due, port_share on public.kl_settlement_lines
  for each row execute function public.tg_kl_settlement_line_shares();

-- ── which bookings belong to an agent, at which end and in which month ────────────────────────────────────────────────────
create or replace function public._kl_soa_bookings(p_ten uuid, p_agent uuid)
returns table (id uuid, ref text, day date, side text, at_end text, port text, terms text, canvassed uuid)
language sql stable security definer set search_path to 'public' as $$
  with b as (
    select x.*, coalesce(x.booking_date, (x.created_at at time zone 'Asia/Kolkata')::date) as d,
           coalesce(x.pod_agent_id::text, nullif(x.destination_agent_id, '')) as dest, nullif(x.origin_agent_id, '') as orig
      from public.bookings x
     where x.tenant_id = p_ten and x.module = 'nvocc' and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and not coalesce(x.is_test, false)
       and coalesce(x.hold_reason, '') !~* '^\s*(cancelled by customer|number free to reuse)')
  select b.id, b.booking_ref, b.d, coalesce(b.direction, 'Export'), e.at_end, trim(e.port), b.freight_terms, b.canvassed_by_agent_id
    from b cross join lateral (values ('POL', b.pol, b.orig), ('POD', b.pod, b.dest)) e(at_end, port, agent)
   where (p_agent is null and e.agent is null)
      or (p_agent is not null and e.agent = p_agent::text) $$;
revoke all on function public._kl_soa_bookings(uuid, uuid) from public, anon, authenticated;

-- boxes for the SOA: the containers on the booking, else the number typed
create or replace function public._kl_soa_boxes(p_booking uuid, out n20 int, out n40 int)
language plpgsql stable security definer set search_path to 'public' as $$
declare q int; t text;
begin
  select count(*) filter (where left(x.z, 2) = '20')::int, count(*) filter (where left(x.z, 2) <> '20')::int into n20, n40 from public.booking_containers bc
    join public.bookings b on b.id = bc.booking_id cross join lateral (select coalesce(nullif(bc.size_group, ''), nullif(trim(b.container_type), '')) z) x
   where bc.booking_id = p_booking and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking');
  if coalesce(n20, 0) + coalesce(n40, 0) = 0 then
    select coalesce(container_qty, 0), coalesce(nullif(trim(container_type), ''), size_of_container, '') into q, t from public.bookings where id = p_booking;
    if t ~ '^\s*20' then n20 := q; n40 := 0; elsif t ~ '^\s*4' then n20 := 0; n40 := q; else n20 := 0; n40 := 0; end if;
  end if;
end $$;
revoke all on function public._kl_soa_boxes(uuid) from public, anon, authenticated;

-- a booking is taken when it is dated in the month, or in an earlier month whose statement had gone out before the booking came
create or replace function public._kl_soa_takes(p_ten uuid, p_agent uuid, p_settlement uuid, p_month date, p_booking uuid, p_day date) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select date_trunc('month', p_day)::date = p_month
      or (p_day < p_month
          and exists (select 1 from public.kl_settlements o where o.tenant_id = p_ten and o.agent_id = p_agent and o.month = date_trunc('month', p_day)::date and o.status <> 'draft')
          and not exists (select 1 from public.kl_settlement_lines l join public.kl_settlements o on o.id = l.settlement_id
                           where l.booking_id = p_booking and o.agent_id = p_agent and o.id <> p_settlement)) $$;
revoke all on function public._kl_soa_takes(uuid, uuid, uuid, date, uuid, date) from public, anon, authenticated;

-- is this worked-out line of the booking one of the given end? (the freight stands at the end where the agent collects it)
create or replace function public._kl_soa_key_at(p_key text, p_booking uuid, p_side text, p_end text) returns boolean
language sql immutable set search_path to 'public' as $$
  select coalesce(p_key = 'local:' || p_booking || ':' || p_end or starts_with(p_key, 'local:' || p_booking || ':' || p_end || ':') or p_key = 'handling:' || p_booking || ':' || p_end
      or (p_key = 'freight:' || p_booking and p_end = case when p_side = 'Import' then 'POL' else 'POD' end), false) $$;
revoke all on function public._kl_soa_key_at(text, uuid, text, text) from public, anon, authenticated;
-- the figures of a statement in one word, to see whether they changed
create or replace function public._kl_soa_sign(p_settlement uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select md5(coalesce(string_agg(concat_ws('|', l.event_key, l.agent_collected, l.kinetic_due, l.agent_share, l.port_share, l.agent_due, l.flagged_no_rate), ';' order by l.event_key), ''))
    from public.kl_settlement_lines l where l.settlement_id = p_settlement and l.event_key is not null and not l.removed $$;
revoke all on function public._kl_soa_sign(uuid) from public, anon, authenticated;

create or replace function public.kl_settlement_build(p_settlement uuid) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); s record; b record; a record; c record; v_n record; v_of record; v_cnt int;
        v_amt numeric; v_rate numeric; v_conv numeric; v_what text; v_flag boolean; v_need text; v_us numeric; v_port numeric;
begin
  select x.id, x.agent_id, x.month, x.currency, x.status, x.fx into s from public.kl_settlements x where x.id = p_settlement and x.tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status <> 'draft' then raise exception 'Only a draft statement can be built.'; end if;
  -- worked-out lines of this draft are made again; a line somebody typed, corrected or took off stays
  delete from public.kl_settlement_lines l where l.settlement_id = s.id and l.event_key is not null and not l.edited and not l.removed;

  for b in
    select k.* from public._kl_soa_bookings(v_ten, s.agent_id) k
     where public._kl_soa_takes(v_ten, s.agent_id, s.id, s.month, k.id, k.day)
     order by k.day, k.ref, k.at_end
  loop
    -- the booking has moved here (another agent or another month): what an unsent statement had worked out for this end goes, or it would be on neither
    delete from public.kl_settlement_lines l using public.kl_settlements o where o.id = l.settlement_id and o.id <> s.id and o.status = 'draft' and l.tenant_id = v_ten and l.booking_id = b.id
       and public._kl_soa_key_at(l.event_key, b.id, b.side, b.at_end) and not l.edited and not l.removed;
    a := null;
    select g.* into a from public.kl_agency_agreements g where g.id = public.kl_agreement_on(s.agent_id, b.port, b.day);
    select * into v_n from public._kl_soa_boxes(b.id);
    select * into v_of from public.kl_booking_ocean_freight(b.id);

    -- 1. freight
    if b.terms is null and b.at_end = (case when b.side = 'Import' then 'POL' else 'POD' end) then
      insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, charge, what, event_key, flagged_no_rate)
      values (v_ten, s.id, b.id, 'freight_collect', b.side, 'Freight', 'Freight terms are not set on the booking: choose Collect or Prepaid', 'freight:' || b.id, true) on conflict do nothing;
    elsif (b.side = 'Import' and b.at_end = 'POL' and b.terms = 'Prepaid') or (b.side = 'Export' and b.at_end = 'POD' and b.terms = 'Collect') then
      v_need := null; v_conv := null;
      if v_of.amount is null then v_what := 'Freight collected by the agent: no ocean freight rate on the booking';
      else
        v_rate := case when v_of.currency = s.currency then 1 else nullif(s.fx ->> v_of.currency, '')::numeric end;
        if v_rate is null then v_need := v_of.currency; else v_conv := round(v_of.amount / v_rate, 2); end if;
        v_what := format('Freight collected by the agent%s', case when v_of.currency <> s.currency then format(' (%s %s)', v_of.currency, to_char(v_of.amount, 'FM999,999,990.00')) else '' end);
      end if;
      insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, charge, what, agent_collected, kinetic_due, port_share, src_currency, src_amount, needs_rate, event_key, flagged_no_rate)
      values (v_ten, s.id, b.id, 'freight_collect', b.side, 'Freight', v_what, v_conv, v_conv, 0, v_of.currency, v_of.amount, v_need, 'freight:' || b.id, v_conv is null) on conflict do nothing;
    end if;

    -- 2. local charges
    if a.id is null then
      insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, charge, what, event_key, flagged_no_rate)
      values (v_ten, s.id, b.id, 'local_charge', b.side, 'Local charges', 'No agreement for ' || coalesce(nullif(b.port, ''), 'the port') || ' on ' || to_char(b.day, 'DD/MM/YYYY'), 'local:' || b.id || ':' || b.at_end, true) on conflict do nothing;
    else
      -- the list goes by the end the agent stands at: at the POL the cargo leaves his port (our Import list), at the POD it arrives (our Export list).
      -- The same as the job for an India booking; a cross trade has an agent at both ends and each is worked out from his own list
      for c in select ch.* from public.kl_agency_agreement_charges ch where ch.agreement_id = a.id and ch.direction = case when b.at_end = 'POL' then 'Import' else 'Export' end order by ch.sort loop
        continue when c.collected_by = 'kinetic' and c.kinetic_share_pct = 100;
        v_amt := case when coalesce(c.rate_20, c.rate_40, c.rate_bl) is null then null
                      when coalesce(c.rate_20, c.rate_40) is not null and (v_n.n20 + v_n.n40 = 0 or (v_n.n20 > 0 and c.rate_20 is null) or (v_n.n40 > 0 and c.rate_40 is null)) then null
                      else coalesce(c.rate_20, 0) * v_n.n20 + coalesce(c.rate_40, 0) * v_n.n40 + coalesce(c.rate_bl, 0) end;
        v_need := null; v_conv := null;
        if v_amt is not null then
          v_rate := case when c.currency = s.currency then 1 else nullif(s.fx ->> c.currency, '')::numeric end;
          if v_rate is null then v_need := c.currency; else v_conv := round(v_amt / v_rate, 2); end if;
        end if;
        v_flag := v_conv is null;
        v_what := c.charge_name || case when v_amt is null then format(': %s', coalesce(c.rate_text, case when v_n.n20 + v_n.n40 = 0 then 'no containers on the booking' else 'no rate for this size' end))
                                        when c.currency <> s.currency then format(' (%s %s)', c.currency, to_char(v_amt, 'FM999,999,990.00')) else '' end;
        v_us := round(v_conv * c.kinetic_share_pct / 100, 2); v_port := round(v_conv * c.port_share_pct / 100, 2);
        if c.collected_by = 'agent' then
          insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, charge, what, agent_collected, kinetic_due, port_share, src_currency, src_amount, needs_rate, event_key, flagged_no_rate)
          values (v_ten, s.id, b.id, 'local_charge', b.side, c.charge_name, v_what, v_conv, v_us, v_port, c.currency, v_amt, v_need, 'local:' || b.id || ':' || b.at_end || ':' || lower(trim(c.charge_name)), v_flag) on conflict do nothing;
        else
          insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, charge, what, agent_due, src_currency, src_amount, needs_rate, event_key, flagged_no_rate)
          values (v_ten, s.id, b.id, 'local_charge', b.side, c.charge_name, v_what || format(', collected by us: %s%% for the agent%s', c.agent_share_pct, case when c.port_share_pct > 0 then format(' and %s%% for the port', c.port_share_pct) else '' end),
                  v_conv - v_us, c.currency, v_amt, v_need, 'local:' || b.id || ':' || b.at_end || ':' || lower(trim(c.charge_name)), v_flag) on conflict do nothing;
        end if;
      end loop;

      -- 3. a fixed amount per box for looking after our own bookings
      if a.own_handling_per_box > 0 and b.canvassed is distinct from s.agent_id then
        v_need := null; v_conv := null; v_amt := (v_n.n20 + v_n.n40) * a.own_handling_per_box;
        v_rate := case when a.currency = s.currency then 1 else nullif(s.fx ->> a.currency, '')::numeric end;
        if v_n.n20 + v_n.n40 > 0 then if v_rate is null then v_need := a.currency; else v_conv := round(v_amt / v_rate, 2); end if; end if;
        insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, charge, what, agent_due, src_currency, src_amount, needs_rate, event_key, flagged_no_rate)
        values (v_ten, s.id, b.id, 'handling', b.side, 'Handling', format('Handling %s × %s %s', v_n.n20 + v_n.n40, a.currency, a.own_handling_per_box), v_conv, a.currency, v_amt, v_need, 'handling:' || b.id || ':' || b.at_end, v_conv is null) on conflict do nothing;
      end if;
    end if;
  end loop;

  -- 4. commission: on the bookings the agent brought in, or on every booking at his port when the agreement says so
  for b in
    select x.id, x.booking_ref ref, coalesce(x.direction, 'Export') side, x.pol, x.pod, x.canvassed_by_agent_id canvassed,
           x.origin_agent_id = s.agent_id::text at_pol, coalesce(x.pod_agent_id::text, x.destination_agent_id) = s.agent_id::text at_pod, coalesce(x.booking_date, (x.created_at at time zone 'Asia/Kolkata')::date) as day
      from public.bookings x
     where x.tenant_id = v_ten and x.module = 'nvocc' and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and not coalesce(x.is_test, false)
       and coalesce(x.hold_reason, '') !~* '^\s*(cancelled by customer|number free to reuse)'
       and (x.canvassed_by_agent_id = s.agent_id or coalesce(x.pod_agent_id::text, x.destination_agent_id) = s.agent_id::text or x.origin_agent_id = s.agent_id::text)
       and public._kl_soa_takes(v_ten, s.agent_id, s.id, s.month, x.id, coalesce(x.booking_date, (x.created_at at time zone 'Asia/Kolkata')::date))
     order by 9, 2
  loop
    delete from public.kl_settlement_lines l using public.kl_settlements o where o.id = l.settlement_id and o.id <> s.id and o.status = 'draft' and l.tenant_id = v_ten
       and l.event_key = 'commission:' || b.id || ':' || s.agent_id and not l.edited and not l.removed;
    a := null;
    select g.* into a from public.kl_agency_agreements g where g.id = coalesce( -- first the agreement of the end he stands at, then, for a booking he brought in, any of the two
      case when b.at_pol then public.kl_agreement_on(s.agent_id, b.pol, b.day) end, case when b.at_pod then public.kl_agreement_on(s.agent_id, b.pod, b.day) end,
      case when b.canvassed = s.agent_id then coalesce(public.kl_agreement_on(s.agent_id, b.pol, b.day), public.kl_agreement_on(s.agent_id, b.pod, b.day)) end);
    continue when b.canvassed is distinct from s.agent_id and (a.id is null or a.commission_scope <> 'all_port_bookings');
    if a.id is null then
      insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, charge, what, event_key, flagged_no_rate)
      values (v_ten, s.id, b.id, 'commission', b.side, 'Commission', 'Agency commission: no agreement on ' || to_char(b.day, 'DD/MM/YYYY'), 'commission:' || b.id || ':' || s.agent_id, true) on conflict do nothing;
      continue;
    end if;
    continue when a.commission_basis is null;
    v_need := null; v_conv := null;
    if a.commission_basis = 'pct_ocean_freight' then
      select * into v_of from public.kl_booking_ocean_freight(b.id);
      if v_of.amount is null then v_what := format('Commission %s%% of ocean freight: no ocean freight rate on the booking', a.commission_value);
      else
        v_amt := v_of.amount * a.commission_value / 100;
        v_rate := case when v_of.currency = s.currency then 1 else nullif(s.fx ->> v_of.currency, '')::numeric end;
        if v_rate is null then v_need := v_of.currency; else v_conv := round(v_amt / v_rate, 2); end if;
        v_what := format('Commission %s%% of freight %s %s', a.commission_value, v_of.currency, to_char(v_of.amount, 'FM999,999,990.00'));
      end if;
    else
      select * into v_n from public._kl_soa_boxes(b.id);
      v_rate := case when a.currency = s.currency then 1 else nullif(s.fx ->> a.currency, '')::numeric end;
      v_amt := case when a.commission_basis = 'per_bl' then a.commission_value when v_n.n20 + v_n.n40 > 0 then (v_n.n20 + v_n.n40) * a.commission_value end;
      if v_amt is not null and v_rate is null then v_need := a.currency; elsif v_amt is not null then v_conv := round(v_amt / v_rate, 2); end if;
      v_what := case when a.commission_basis = 'per_bl' then format('Commission %s %s per BL', a.currency, a.commission_value) else format('Commission %s × %s %s', v_n.n20 + v_n.n40, a.currency, a.commission_value) end;
    end if;
    insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, charge, what, agent_due, needs_rate, event_key, flagged_no_rate)
    values (v_ten, s.id, b.id, 'commission', b.side, 'Commission', v_what, v_conv, v_need, 'commission:' || b.id || ':' || s.agent_id, v_conv is null) on conflict do nothing;
  end loop;

  select count(*) into v_cnt from public.kl_settlement_lines where settlement_id = s.id;
  return v_cnt;
end $$;

-- the rate of another currency for one statement, and the lines worked out again
create or replace function public.kl_settlement_set_fx(p_settlement uuid, p_currency text, p_rate numeric) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); s record; v_c text := upper(trim(coalesce(p_currency, '')));
begin
  select id, status, currency into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status <> 'draft' then raise exception 'The rate can only change while the statement is a draft.'; end if;
  if v_c !~ '^[A-Z]{3}$' or v_c = s.currency then raise exception 'Type a currency other than %.', s.currency; end if;
  if p_rate is null or p_rate <= 0 or p_rate > 1000000 then raise exception 'Type how many % make 1 %.', v_c, s.currency; end if;
  update public.kl_settlements set fx = fx || jsonb_build_object(v_c, p_rate) where id = s.id;
  perform public.kl_settlement_build(s.id);
end $$;

create or replace function public.kl_settlement_set_line(p_line uuid, p_collected numeric, p_kinetic numeric, p_agent numeric, p_removed boolean default false) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_status text; v_flag boolean;
begin
  select s.status, l.flagged_no_rate into v_status, v_flag from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id
   where l.id = p_line and l.tenant_id = v_ten for update of l, s;
  if not found then raise exception 'Line not found.'; end if;
  if v_status <> 'draft' then raise exception 'Lines can only change while the statement is a draft (or by accepting a dispute).'; end if;
  if coalesce(p_collected, 0) < 0 or coalesce(p_kinetic, 0) < 0 or coalesce(p_agent, 0) < 0 then raise exception 'An amount cannot be below zero. Use the other column instead.'; end if;
  if p_kinetic > p_collected then raise exception 'Our share is more than what the agent collected.'; end if;
  if coalesce(p_removed, false) then update public.kl_settlement_lines set removed = true where id = p_line; return; end if;
  if coalesce(p_collected, p_kinetic, p_agent) is null then -- put back a line that was red: it is red again
    update public.kl_settlement_lines set removed = false, edited = false, flagged_no_rate = true where id = p_line and removed;
    if not found then raise exception 'Type at least one amount, or take the line off.'; end if;
    return;
  end if;
  update public.kl_settlement_lines set edited = edited or (agent_collected, kinetic_due, agent_due) is distinct from (p_collected, p_kinetic, p_agent),
         agent_collected = p_collected, kinetic_due = p_kinetic, agent_due = p_agent, flagged_no_rate = false, needs_rate = null, removed = false
   where id = p_line;
end $$;

-- a line typed by hand; the detention share comes from the agreement at the agent's port on the booking's date
create or replace function public.kl_settlement_add_line(p_settlement uuid, p_booking uuid, p_kind text, p_side text, p_what text,
       p_collected numeric, p_kinetic numeric, p_agent numeric) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); s record; b record; v_id uuid; v_pct numeric; v_side text;
begin
  select id, agent_id, status, month into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status <> 'draft' then raise exception 'Lines can only be added to a draft. A correction after it is finalised goes into next month.'; end if;
  if coalesce(trim(p_what), '') = '' then raise exception 'Say what the line is for.'; end if;
  if p_kind not in ('dnd_share', 'manual') then raise exception 'Only detention shares and manual lines are typed.'; end if;
  if coalesce(p_collected, 0) < 0 or coalesce(p_kinetic, 0) < 0 or coalesce(p_agent, 0) < 0 then raise exception 'An amount cannot be below zero. Use the other column instead.'; end if;
  if p_booking is not null then
    select pol, pod, direction, coalesce(booking_date, (created_at at time zone 'Asia/Kolkata')::date) as day, origin_agent_id into b from public.bookings where id = p_booking and tenant_id = v_ten and module = 'nvocc';
    if not found then raise exception 'Booking not found.'; end if;
    v_side := b.direction;
  end if;
  if p_kind = 'dnd_share' and p_kinetic is null and p_collected is not null then
    if p_booking is null then raise exception 'Type the booking number, or our share.'; end if;
    select dnd_kinetic_share_pct into v_pct from public.kl_agency_agreements
     where id = public.kl_agreement_on(s.agent_id, case when b.origin_agent_id = s.agent_id::text then b.pol else b.pod end, b.day);
    if v_pct is null then raise exception 'The agreement has no detention share for this booking: type our share.'; end if;
    p_kinetic := round(p_collected * v_pct / 100, 2);
  end if;
  if p_kinetic > p_collected then raise exception 'Our share is more than what the agent collected.'; end if;
  if coalesce(p_collected, p_kinetic, p_agent) is null then raise exception 'Type at least one amount.'; end if;
  insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, charge, what, agent_collected, kinetic_due, agent_due, edited)
  values (v_ten, s.id, p_booking, p_kind, coalesce(v_side, p_side, 'Import'), case p_kind when 'dnd_share' then 'Detention' else 'Other' end, trim(p_what), p_collected, p_kinetic, p_agent, true) returning id into v_id;
  return v_id;
end $$;

-- ── what is left to settle ─────────────────────────────────────────────────────────────────────────────────────────────────
-- one statement's own balance: above 0 the agent owes us
create or replace function public._kl_settlement_open(p_settlement uuid) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select round(coalesce((select sum(coalesce(l.kinetic_due, 0) - coalesce(l.agent_due, 0)) from public.kl_settlement_lines l where l.settlement_id = p_settlement and not l.removed), 0)
             - coalesce((select sum(p.amount) from public.kl_settlement_payments p where p.settlement_id = p_settlement and p.removed_at is null), 0), 2) $$;
revoke all on function public._kl_settlement_open(uuid) from public, anon, authenticated;

create or replace function public._kl_settlement_brought(p_settlement uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'ref', o.ref, 'month', o.month, 'amount', o.bal) order by o.month), '[]'::jsonb)
    from (select e.id, e.ref, e.month, public._kl_settlement_open(e.id) bal from public.kl_settlements s
            join public.kl_settlements e on e.tenant_id = s.tenant_id and e.agent_id = s.agent_id and e.currency = s.currency and e.month < s.month and e.status in ('sent', 'finalised')
           where s.id = p_settlement) o where o.bal <> 0 $$;
revoke all on function public._kl_settlement_brought(uuid) from public, anon, authenticated;

create or replace function public.kl_settlement_balance(p_settlement uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s record; v_net numeric; v_b jsonb; v_bt numeric; v_left numeric;
begin
  select x.id, x.agent_id, x.tenant_id, x.status, x.brought, x.month, x.currency into s from public.kl_settlements x where x.id = p_settlement and x.tenant_id = public.auth_tenant_id();
  if not found or not public.kl_tenant(s.tenant_id) or not (public.kl_sees_profit() or (public.portal_agent_id() = s.agent_id and s.status <> 'draft')) then
    raise exception 'Statement not found' using errcode = '42501'; end if;
  select coalesce(sum(coalesce(l.kinetic_due, 0) - coalesce(l.agent_due, 0)), 0) into v_net from public.kl_settlement_lines l where l.settlement_id = s.id and not l.removed;
  -- net + brought - paid = left, always: brought is what the earlier months stood at before this month's payments; paid is what was typed on this statement or a later one
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'ref', x.ref, 'month', x.month, 'amount', x.bal) order by x.month) filter (where x.bal <> 0), '[]'::jsonb), coalesce(sum(x.bal), 0), coalesce(sum(x.open), 0) into v_b, v_bt, v_left
    from (select e.id, e.ref, e.month, public._kl_settlement_open(e.id) open,
                 public._kl_settlement_open(e.id) + coalesce((select sum(p.amount) from public.kl_settlement_payments p join public.kl_settlements r on r.id = p.recorded_on where p.settlement_id = e.id and p.removed_at is null and r.month >= s.month), 0) bal
            from public.kl_settlements e where e.tenant_id = s.tenant_id and e.agent_id = s.agent_id and e.currency = s.currency and e.month < s.month and e.status <> 'draft') x;
  v_left := v_left + public._kl_settlement_open(s.id);
  return jsonb_build_object('net', v_net, 'brought', v_b, 'brought_total', v_bt, 'paid', v_net + v_bt - v_left,
    'own_open', public._kl_settlement_open(s.id),
    'left', v_left,
    'payments', coalesce((select jsonb_agg(jsonb_build_object('group', g.group_id, 'amount', g.amt, 'total', g.total, 'on', g.paid_on, 'ref', g.ref, 'by', g.by_name, 'settles', g.settles, 'typed_on', g.typed_on) order by g.paid_on, g.at)
       from (select p.group_id, max(p.paid_total) total, sum(p.amount) amt,  -- the part of the payment that settles this month and the ones before
                    max(p.paid_on) paid_on, max(p.ref) ref, max(p.by_name) by_name, min(p.created_at) at,
                    jsonb_agg(jsonb_build_object('month', e.month, 'ref', e.ref, 'amount', p.amount) order by e.month) settles, max(r.ref) typed_on
               from public.kl_settlement_payments p join public.kl_settlements e on e.id = p.settlement_id join public.kl_settlements r on r.id = p.recorded_on
              where p.removed_at is null and p.tenant_id = s.tenant_id and e.agent_id = s.agent_id and e.currency = s.currency and e.month <= s.month and r.month >= s.month
              group by p.group_id) g), '[]'::jsonb));
end $$;

create or replace function public.kl_settlement_send(p_settlement uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); s record; v_old text;
begin
  select id, status, agent_id, month, currency into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status <> 'draft' then raise exception 'This statement has already been sent.'; end if;
  select o.ref into v_old from public.kl_settlements o where o.tenant_id = v_ten and o.agent_id = s.agent_id and o.month < s.month and o.status = 'draft'
     and exists (select 1 from public.kl_settlement_lines l where l.settlement_id = o.id and not l.removed) order by o.month limit 1;
  if v_old is not null then raise exception 'Send % first: its balance is carried into this one.', v_old; end if;
  -- what goes out is what the bookings and the agreement say now, not what they said when the page was opened
  v_old := public._kl_soa_sign(s.id); perform public.kl_settlement_build(s.id);
  if public._kl_soa_sign(s.id) <> v_old then raise exception 'A booking or the agreement has changed since this statement was worked out. Check the new figures, then send it.'; end if;
  if exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed and flagged_no_rate) then
    raise exception 'Some lines are still red. Price them, type the missing rate, or take them off before sending.';
  end if;
  if not exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed) then raise exception 'The statement has no lines.'; end if;
  update public.kl_settlements set status = 'sent', sent_at = now(), sent_by = auth.uid() where id = p_settlement;
end $$;

-- one payment over the open statements up to this one: first what stands the other way is set off, then the oldest month is settled first
create or replace function public._kl_settlement_allocate(p_settlement uuid, p_amount numeric, p_on date, p_ref text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s record; o record; v_total numeric; v_sgn int; v_pool numeric := p_amount; v_a numeric; v_g uuid := gen_random_uuid(); v_me text;
begin
  select * into s from public.kl_settlements where id = p_settlement;
  select name into v_me from public.profiles where id = auth.uid();
  perform 1 from public.kl_settlements e where e.tenant_id = s.tenant_id and e.agent_id = s.agent_id and e.currency = s.currency and e.month <= s.month and e.status = 'finalised' for update;
  select coalesce(sum(public._kl_settlement_open(e.id)), 0) into v_total from public.kl_settlements e
   where e.tenant_id = s.tenant_id and e.agent_id = s.agent_id and e.currency = s.currency and e.month <= s.month and e.status = 'finalised';
  v_sgn := sign(v_total);
  if v_sgn = 0 and p_amount > 0 then raise exception 'There is nothing left to settle.'; end if;
  if v_sgn <> 0 and coalesce(p_amount, 0) <= 0 then raise exception 'Type the amount paid.'; end if;
  if p_amount > abs(v_total) + 0.005 then raise exception 'That is more than what is left: % %.', s.currency, to_char(abs(v_total), 'FM999,999,990.00'); end if;
  for o in select e.id, public._kl_settlement_open(e.id) bal from public.kl_settlements e
            where e.tenant_id = s.tenant_id and e.agent_id = s.agent_id and e.currency = s.currency and e.month <= s.month and e.status = 'finalised'
            order by (sign(public._kl_settlement_open(e.id)) = v_sgn), e.month loop
    v_a := case when v_sgn = 0 or sign(o.bal) <> v_sgn then o.bal else v_sgn * least(v_pool, abs(o.bal)) end;
    if v_a <> 0 then
      insert into public.kl_settlement_payments (tenant_id, settlement_id, recorded_on, group_id, amount, paid_total, paid_on, ref, by_name)
      values (s.tenant_id, o.id, s.id, v_g, v_a, v_sgn * p_amount, p_on, nullif(trim(p_ref), ''), v_me);
      v_pool := v_pool - v_sgn * v_a;
    end if;
    if public._kl_settlement_open(o.id) = 0 then
      update public.kl_settlements set status = 'settled', settled_at = now(), paid_on = p_on, paid_ref = nullif(trim(p_ref), ''),
             paid_amount = (select abs(coalesce(sum(p.amount), 0)) from public.kl_settlement_payments p where p.settlement_id = o.id and p.removed_at is null) where id = o.id;
    end if;
  end loop;
end $$;
revoke all on function public._kl_settlement_allocate(uuid, numeric, date, text) from public, anon, authenticated;

create or replace function public.kl_settlement_finalise(p_settlement uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); s record; v_old text; v_b jsonb;
begin
  select id, status, agent_id, month, currency into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status <> 'sent' then raise exception 'Send the statement to the agent before finalising it.'; end if;
  if exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed and agent_says = 'disputed') then
    raise exception 'Settle the disputed lines first: reply until the agent agrees, or accept and re-issue.';
  end if;
  select o.ref into v_old from public.kl_settlements o where o.tenant_id = v_ten and o.agent_id = s.agent_id and o.month < s.month and o.status = 'sent' order by o.month limit 1;
  if v_old is not null then raise exception 'Finalise % first: its balance is carried into this one.', v_old; end if;
  v_b := public._kl_settlement_brought(s.id);
  update public.kl_settlements set status = 'finalised', finalised_at = now(), finalised_by = auth.uid(), brought = v_b where id = p_settlement;
  -- nothing left on either side: it closes by itself
  if public._kl_settlement_open(s.id) + coalesce((select sum((x ->> 'amount')::numeric) from jsonb_array_elements(v_b) x), 0) = 0 then
    perform public._kl_settlement_allocate(s.id, 0, (now() at time zone 'Asia/Kolkata')::date, 'Set off, nothing to pay');
  end if;
end $$;

create or replace function public.kl_settlement_record_payment(p_settlement uuid, p_amount numeric, p_on date, p_ref text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_status text;
begin
  select status into v_status from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if v_status = 'settled' then raise exception 'This statement is settled already.'; end if;
  if v_status <> 'finalised' then raise exception 'Finalise the statement before recording the payment.'; end if;
  if p_amount is null or p_amount < 0 or p_amount <> round(p_amount, 2) then raise exception 'Type the amount paid.'; end if;
  if p_on is null then raise exception 'Type the date of the payment.'; end if;
  if p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The payment date is in the future.'; end if;
  if exists (select 1 from public.kl_settlements s join public.kl_settlements n on n.tenant_id = s.tenant_id and n.agent_id = s.agent_id and n.currency = s.currency and n.month > s.month and n.status = 'finalised' where s.id = p_settlement) then
    raise exception 'This balance has been carried into a later statement. Record the payment there.'; end if;
  perform public._kl_settlement_allocate(p_settlement, p_amount, p_on, p_ref);
end $$;

create or replace function public.kl_settlement_payment_undo(p_group uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_me text; v_n int;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for taking the payment off.'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform 1 from public.kl_settlements s where s.tenant_id = v_ten and s.id in (select settlement_id from public.kl_settlement_payments where group_id = p_group) for update;
  update public.kl_settlement_payments set removed_at = now(), removed_by = coalesce(v_me, 'Admin'), remove_reason = trim(p_reason) where group_id = p_group and tenant_id = v_ten and removed_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'That payment is not there any more.'; end if;
  update public.kl_settlements s set status = 'finalised', settled_at = null, paid_on = null, paid_ref = null, paid_amount = null
   where s.id in (select settlement_id from public.kl_settlement_payments where group_id = p_group) and s.status = 'settled' and public._kl_settlement_open(s.id) <> 0;
end $$;

-- ── the whole statement in one read ────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.kl_settlement_sheet(p_settlement uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); s record; g record;
begin
  select * into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten;
  if not found then raise exception 'Statement not found.'; end if;
  select a.id, a.name, a.country, nullif(trim(concat_ws(', ', nullif(trim(a.address), ''), nullif(trim(a.city), ''))), '') address into g from public.agents a where a.id = s.agent_id;
  return jsonb_build_object('id', s.id, 'ref', s.ref, 'month', s.month, 'currency', s.currency, 'status', s.status, 'fx', s.fx,
    'sent_at', s.sent_at, 'finalised_at', s.finalised_at, 'settled_at', s.settled_at, 'agent', jsonb_build_object('id', g.id, 'name', g.name, 'country', g.country, 'address', g.address),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'ref', b.booking_ref, 'date', coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date), 'side', coalesce(b.direction, 'Export'),
          'pol', b.pol, 'pod', b.pod, 'terms', b.freight_terms, 'n20', n.n20, 'n40', n.n40, 'etd', b.etd::date, 'eta', b.eta::date, 'closed_later', coalesce(b.cancelled, false) or coalesce(b.voided, false),
          'bl', (select string_agg(nullif(trim(l.bl_number), ''), ', ' order by l.bl_number) from public.bls l where l.booking_id = b.id and lower(l.role) = 'house' and l.cancelled_at is null))
          order by coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date), b.booking_ref)
        from public.bookings b cross join lateral public._kl_soa_boxes(b.id) n where b.id in (select l.booking_id from public.kl_settlement_lines l where l.settlement_id = s.id)), '[]'::jsonb),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'booking_id', l.booking_id, 'kind', l.kind, 'side', l.side, 'charge', l.charge, 'what', l.what, 'collected', l.agent_collected,
          'ours', l.kinetic_due, 'agent_share', l.agent_share, 'port_share', l.port_share, 'agent_due', l.agent_due, 'src_currency', l.src_currency, 'src_amount', l.src_amount, 'needs_rate', l.needs_rate,
          'red', l.flagged_no_rate, 'removed', l.removed, 'edited', l.edited or l.event_key is null, 'says', l.agent_says, 'dispute', l.dispute_note, 'dispute_at', l.dispute_at, 'reply', l.admin_reply, 'replied_at', l.replied_at)
          order by case l.kind when 'freight_collect' then 1 when 'local_charge' then 2 when 'dnd_share' then 3 when 'manual' then 4 when 'handling' then 5 else 6 end, l.created_at, l.charge)
        from public.kl_settlement_lines l where l.settlement_id = s.id), '[]'::jsonb),
    'balance', public.kl_settlement_balance(s.id),
    'agreements', coalesce((select jsonb_agg(jsonb_build_object('ref', a.ref, 'port', a.port, 'from', a.valid_from, 'to', a.valid_to) order by a.port, a.valid_from) from public.kl_agency_agreements a
        where a.tenant_id = v_ten and a.agent_id = s.agent_id and a.status in ('active', 'terminated') and a.valid_from < (s.month + interval '1 month')::date and (a.valid_to is null or a.valid_to >= s.month)), '[]'::jsonb),
    -- bookings of the month at a port of this agent that have no agent yet: they are on nobody's statement
    'no_agent', case when s.status <> 'draft' then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'ref', k.ref, 'date', k.day, 'side', k.side, 'end', k.at_end, 'port', k.port) order by k.day, k.ref)
        from public._kl_soa_bookings(v_ten, null) k where k.day between s.month and (s.month + interval '1 month - 1 day')::date and public.kl_agreement_on(s.agent_id, k.port, k.day) is not null), '[]'::jsonb) end,
    -- bookings that belong here now, but stand on another statement: they moved to this agent or month later, and are not billed twice
    'elsewhere', case when s.status <> 'draft' then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'ref', x.ref, 'on', x.o_ref, 'on_id', x.o_id) order by x.ref, x.o_ref)
        from (select distinct k.id, k.ref, o.ref o_ref, o.id o_id from public._kl_soa_bookings(v_ten, s.agent_id) k join public.kl_settlement_lines l on l.booking_id = k.id join public.kl_settlements o on o.id = l.settlement_id
               where o.id <> s.id and o.tenant_id = v_ten and public._kl_soa_key_at(l.event_key, k.id, k.side, k.at_end) and public._kl_soa_takes(v_ten, s.agent_id, s.id, s.month, k.id, k.day)) x), '[]'::jsonb) end);
end $$;

-- put an agent on a booking from the SOA screen
create or replace function public.kl_booking_agent_set(p_booking uuid, p_agent uuid, p_end text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin();
begin
  if p_end not in ('POL', 'POD') then raise exception 'Choose the POL or the POD.'; end if;
  if not exists (select 1 from public.agents where id = p_agent and tenant_id = v_ten) then raise exception 'Agent not found.'; end if;
  if p_end = 'POL' then update public.bookings set origin_agent_id = p_agent::text where id = p_booking and tenant_id = v_ten and module = 'nvocc' and nullif(origin_agent_id, '') is null;
  else update public.bookings set pod_agent_id = p_agent, destination_agent_id = p_agent::text where id = p_booking and tenant_id = v_ten and module = 'nvocc' and coalesce(pod_agent_id::text, nullif(destination_agent_id, '')) is null; end if;
  if not found then raise exception 'That booking already has an agent, or it was not found.'; end if;
end $$;

-- ── the red note: who has last month (or an earlier one) not settled. Anyone but an Admin gets no rows ─────────────────────
create or replace function public.kl_agents_unsettled(p_agent uuid default null)
returns table (agent_id uuid, agent_name text, settlement_id uuid, ref text, month date, state text, currency text, open numeric)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_this date := date_trunc('month', now() at time zone 'Asia/Kolkata')::date; v_last date := (v_this - interval '1 month')::date;
begin
  if v_ten is null or not public.kl_tenant(v_ten) or not public.kl_sees_profit() then return; end if;
  return query
  select s.agent_id, a.name, s.id, s.ref, s.month, s.status, s.currency, public._kl_settlement_open(s.id)
    from public.kl_settlements s join public.agents a on a.id = s.agent_id
   where s.tenant_id = v_ten and s.month < v_this and s.status <> 'settled' and (p_agent is null or s.agent_id = p_agent)
     and (s.status <> 'draft' or exists (select 1 from public.kl_settlement_lines l where l.settlement_id = s.id and not l.removed))
  union all
  select g.agent_id, a.name, null::uuid, null::text, m.mon, 'not started', null::text, null::numeric
    from (select distinct x.agent_id from public.kl_agency_agreements x where x.tenant_id = v_ten and (x.status = 'active' or (x.status = 'terminated' and x.valid_to >= v_last)) and x.valid_from < v_this and (p_agent is null or x.agent_id = p_agent)) g
    join public.agents a on a.id = g.agent_id
    -- last month, and any month skipped since this agent's first statement
    cross join lateral (select distinct date_trunc('month', k.day)::date mon from public._kl_soa_bookings(v_ten, g.agent_id) k
                         where k.day < v_this and k.day >= least(v_last, coalesce((select min(s.month) from public.kl_settlements s where s.tenant_id = v_ten and s.agent_id = g.agent_id), v_last))) m
   where not exists (select 1 from public.kl_settlements s where s.tenant_id = v_ten and s.agent_id = g.agent_id and s.month = m.mon)
   order by 5, 2;
end $$;

drop function if exists public.kl_settlement_list();
create function public.kl_settlement_list() returns table (id uuid, agent_id uuid, agent_name text, month date, ref text, currency text,
       status text, kinetic_due numeric, agent_due numeric, net numeric, lines integer, flagged integer, disputed integer, paid_amount numeric, open numeric, bookings integer)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin();
begin
  return query
  select s.id, s.agent_id, a.name, s.month, s.ref, s.currency, s.status, t.kinetic_due, t.agent_due, t.net, t.lines, t.flagged, t.disputed, s.paid_amount, public._kl_settlement_open(s.id),
         (select count(distinct l.booking_id)::int from public.kl_settlement_lines l where l.settlement_id = s.id and not l.removed)
    from public.kl_settlements s join public.agents a on a.id = s.agent_id
    cross join lateral public.kl_settlement_totals(s.id) t
   where s.tenant_id = v_ten
   order by s.month desc, a.name;
end $$;

-- a month that has not started cannot be opened; a corrected line cannot give us more than the agent collected
do $$ declare d text; a text; begin
  select pg_get_functiondef('public.kl_settlement_open(uuid, date)'::regprocedure) into d;
  a := '  if v_id is not null then return v_id; end if;' || chr(10);
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'kl_settlement_open has changed: look at it again'; end if;
  execute replace(d, a, a || '  if v_m is null or v_m > (now() at time zone ''Asia/Kolkata'')::date then raise exception ''That month has not started yet.''; end if;' || chr(10));
  select pg_get_functiondef('public.kl_settlement_accept_dispute(uuid, numeric, numeric, numeric, text)'::regprocedure) into d;
  a := 'then raise exception ''Type the corrected amounts.''; end if;' || chr(10);
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'kl_settlement_accept_dispute has changed: look at it again'; end if;
  execute replace(d, a, a || '  if p_collected < 0 or p_kinetic < 0 or p_agent < 0 then raise exception ''An amount cannot be below zero. Use the other column instead.''; end if;' || chr(10)
    || '  if p_kinetic > p_collected then raise exception ''Our share is more than what the agent collected.''; end if;' || chr(10));
end $$;

-- the Agents list: "Open NVOCC SOA" is what is left after payments, no longer the whole of every open month
do $$ declare d text; begin
  select pg_get_functiondef('public.kl_agents_overview()'::regprocedure) into d;
  if (length(d) - length(replace(d, 'select sum(t.net) from public.kl_settlements s cross join lateral public.kl_settlement_totals(s.id) t', ''))) / length('select sum(t.net) from public.kl_settlements s cross join lateral public.kl_settlement_totals(s.id) t') <> 1 then
    raise exception 'kl_agents_overview has changed: look at it again'; end if;
  execute replace(d, 'select sum(t.net) from public.kl_settlements s cross join lateral public.kl_settlement_totals(s.id) t', 'select sum(public._kl_settlement_open(s.id)) from public.kl_settlements s');
end $$;

do $$ declare f text; begin
  foreach f in array array['kl_settlement_build(uuid)', 'kl_settlement_set_fx(uuid, text, numeric)', 'kl_settlement_set_line(uuid, numeric, numeric, numeric, boolean)', 'kl_settlement_balance(uuid)', 'kl_settlement_send(uuid)',
    'kl_settlement_finalise(uuid)', 'kl_settlement_record_payment(uuid, numeric, date, text)', 'kl_settlement_payment_undo(uuid, text)', 'kl_settlement_sheet(uuid)', 'kl_booking_agent_set(uuid, uuid, text)', 'kl_agents_unsettled(uuid)', 'kl_settlement_list()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

insert into public._functions_before (migration, signature, body) values (3541, '(done)', 'select 1');
