-- 1009 (Kinetic P8, K16 / K17 / K18): agency agreements for NVOCC agents and the monthly agent settlement.
-- DRAFT for Siddharth. Not run on Supabase. Needs 1000, 1001, 1002 (btree_gist), 1004 (booking_containers).
-- Kinetic only (kl_tenant). RKS and Fedrex are untouched; nothing of theirs is read or changed.
--
-- Why beside the RKS SOA engine and not inside it (pack 006 wanted columns on soa_agreements / soa_lines):
--   * soa_agreement_on() (0168) picks ANY agreement of the agent at that port on that day. Kinetic forwarding (KLF) uses
--     the RKS SOA on the same tenant, so an NVOCC agreement in soa_agreements would be read as a KLF agreement.
--   * soa_lines needs billed_usd (not null), sections A-E, the RKS statuses and sources; soa_months has the RKS statuses
--     and one row per agent and month, which KLF already uses. NVOCC lines (agent collected / Kinetic due / agent due,
--     agreed or disputed) do not fit without changing RKS rules.
--   So the agreement and the monthly statement have their own Kinetic tables, with the same Admin-only rule as the RKS
--   SOA (kl_sees_profit), and the K17 page is reached from the same "SOA & settlement" menu. Question 22 in the notes.
-- Money rule: every table here is Admin only (kl_sees_profit, never a tick). Staff get one function (kl_agents_overview)
-- that gives role, ports, agreement ref / status / end date, portal users and boxes at port, and the open SOA only to Admin.
-- Pre-check for whole-row reads: bookings get one new column (canvassed_by_agent_id); no column is blocked, no RLS changes
-- on bookings. Functions below read named booking columns only. agents get one new column (kl_role).

begin;

-- ---------------------------------------------------------------------------
-- 1. Agent role and the canvassing agent on a booking
-- ---------------------------------------------------------------------------
alter table public.agents add column if not exists kl_role text;          -- null = forwarding (as RKS)
do $$ begin
  alter table public.agents add constraint agents_kl_role_chk check (kl_role is null or kl_role in ('nvocc', 'forwarding', 'both'));
exception when duplicate_object then null; end $$;

alter table public.bookings add column if not exists canvassed_by_agent_id uuid references public.agents(id) on delete set null;

-- ---------------------------------------------------------------------------
-- 2. Agreements (K16)
-- ---------------------------------------------------------------------------
create table if not exists public.kl_agency_agreements (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null default public.auth_tenant_id() references public.tenants(id),
  ref                    text not null,                                   -- KL-AA-007
  agent_id               uuid not null references public.agents(id) on delete restrict,
  port                   text not null check (length(trim(port)) > 0),
  status                 text not null default 'draft' check (status in ('draft', 'active', 'terminated')),  -- expired is worked out from valid_to
  valid_from             date not null,
  valid_to               date,
  currency               text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  commission_basis       text check (commission_basis in ('pct_ocean_freight', 'per_box', 'per_bl')),
  commission_value       numeric check (commission_value is null or commission_value >= 0),
  commission_scope       text not null default 'canvassed_only' check (commission_scope in ('canvassed_only', 'all_port_bookings')),
  own_handling_per_box   numeric check (own_handling_per_box is null or own_handling_per_box >= 0),
  dnd_kinetic_share_pct  numeric check (dnd_kinetic_share_pct is null or dnd_kinetic_share_pct between 0 and 100),
  free_days_dry          integer check (free_days_dry is null or free_days_dry >= 0),
  free_days_special      integer check (free_days_special is null or free_days_special >= 0),
  payment_terms_days     integer check (payment_terms_days is null or payment_terms_days >= 0),
  signed_copy_name       text,                                            -- placeholder: the file itself is not uploaded yet
  note                   text,
  replaces_id            uuid references public.kl_agency_agreements(id),
  ended_note             text,
  created_by             uuid default auth.uid(),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from),
  check ((commission_basis is null) = (commission_value is null)),
  unique (tenant_id, ref)
);
-- One live agreement per agent and port for any date (edge case: two agreements overlap)
do $$ begin
  alter table public.kl_agency_agreements add constraint kl_agency_agreements_no_overlap exclude using gist
    (tenant_id with =, agent_id with =, (lower(trim(port))) with =, daterange(valid_from, coalesce(valid_to, 'infinity'::date), '[]') with &&)
    where (status = 'active');
exception when duplicate_object or duplicate_table then null; end $$;
create index if not exists kl_agency_agreements_agent on public.kl_agency_agreements (agent_id);

create table if not exists public.kl_agency_agreement_charges (
  id                 uuid primary key default gen_random_uuid(),
  agreement_id       uuid not null references public.kl_agency_agreements(id) on delete cascade,
  sort               integer not null default 0,
  charge_name        text not null check (length(trim(charge_name)) > 0),
  rate_20            numeric check (rate_20 is null or rate_20 >= 0),
  rate_40            numeric check (rate_40 is null or rate_40 >= 0),
  rate_text          text,                                                -- 'CRO tariff' when it is not a flat rate
  currency           text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  collected_by       text not null default 'agent' check (collected_by in ('agent', 'kinetic')),
  kinetic_share_pct  numeric not null default 0 check (kinetic_share_pct between 0 and 100)
);
create index if not exists kl_agency_agreement_charges_agr on public.kl_agency_agreement_charges (agreement_id);

-- ---------------------------------------------------------------------------
-- 3. Monthly settlement (K17)
-- ---------------------------------------------------------------------------
create table if not exists public.kl_settlements (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null default public.auth_tenant_id() references public.tenants(id),
  agent_id         uuid not null references public.agents(id) on delete restrict,
  month            date not null check (month = date_trunc('month', month)::date),
  ref              text not null,                                        -- GS-SOA-2611
  currency         text not null default 'USD',
  status           text not null default 'draft' check (status in ('draft', 'sent', 'finalised', 'settled')),
  sent_at          timestamptz,
  sent_by          uuid,
  finalised_at     timestamptz,
  finalised_by     uuid,
  settled_at       timestamptz,
  paid_amount      numeric,
  paid_on          date,
  paid_ref         text,
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  unique (tenant_id, agent_id, month),
  unique (tenant_id, ref)
);

create table if not exists public.kl_settlement_lines (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null default public.auth_tenant_id() references public.tenants(id),
  settlement_id    uuid not null references public.kl_settlements(id) on delete cascade,
  booking_id       uuid references public.bookings(id) on delete set null,
  kind             text not null check (kind in ('commission', 'freight_collect', 'local_charge', 'handling', 'dnd_share', 'manual')),
  side             text not null check (side in ('Export', 'Import')),
  what             text not null,
  agent_collected  numeric,
  kinetic_due      numeric,
  agent_due        numeric,
  event_key        text,                                                 -- 'commission:<booking>' ... posts once
  flagged_no_rate  boolean not null default false,                       -- no agreement or no rate: Admin prices it; never billed at zero
  removed          boolean not null default false,                       -- taken off by the Admin; kept so a rebuild does not add it again
  agent_says       text not null default 'pending' check (agent_says in ('pending', 'agreed', 'disputed')),
  dispute_note     text,
  dispute_at       timestamptz,
  admin_reply      text,
  replied_at       timestamptz,
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now()
);
create unique index if not exists kl_settlement_lines_event_once on public.kl_settlement_lines (tenant_id, event_key) where event_key is not null;
create index if not exists kl_settlement_lines_settlement on public.kl_settlement_lines (settlement_id);

-- ---------------------------------------------------------------------------
-- 4. RLS: Admin of Kinetic only. No direct writes for anybody: functions only.
-- ---------------------------------------------------------------------------
alter table public.kl_agency_agreements enable row level security;
alter table public.kl_agency_agreement_charges enable row level security;
alter table public.kl_settlements enable row level security;
alter table public.kl_settlement_lines enable row level security;
revoke all on public.kl_agency_agreements, public.kl_agency_agreement_charges, public.kl_settlements, public.kl_settlement_lines from public, anon, authenticated;
grant select on public.kl_agency_agreements, public.kl_agency_agreement_charges, public.kl_settlements, public.kl_settlement_lines to authenticated;

drop policy if exists "kl agreements admin read" on public.kl_agency_agreements;
create policy "kl agreements admin read" on public.kl_agency_agreements for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()));
drop policy if exists "kl agreement charges admin read" on public.kl_agency_agreement_charges;
create policy "kl agreement charges admin read" on public.kl_agency_agreement_charges for select to authenticated
  using ((select public.kl_sees_profit()) and exists (select 1 from public.kl_agency_agreements a where a.id = agreement_id and a.tenant_id = (select public.auth_tenant_id())));
drop policy if exists "kl settlements admin read" on public.kl_settlements;
create policy "kl settlements admin read" on public.kl_settlements for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()));
drop policy if exists "kl settlement lines admin read" on public.kl_settlement_lines;
create policy "kl settlement lines admin read" on public.kl_settlement_lines for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()));

-- ---------------------------------------------------------------------------
-- 5. Helpers
-- ---------------------------------------------------------------------------
create or replace function public.kl_agency_admin() returns uuid
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if not public.kl_tenant(v_ten) then raise exception 'Agency agreements and agent settlement are a Kinetic feature.' using errcode = '42501'; end if;
  if not public.kl_sees_profit() then raise exception 'Agency agreements and agent settlement are for Admins only.' using errcode = '42501'; end if;
  return v_ten;
end $$;
revoke all on function public.kl_agency_admin() from public, anon, authenticated;

-- The live agreement for an agent at a port on a date (expired is by date; terminated and draft never count)
create or replace function public.kl_agreement_on(p_agent uuid, p_port text, p_on date) returns uuid
language sql stable security definer set search_path to 'public' as $$
  select a.id from public.kl_agency_agreements a
   where a.tenant_id = public.auth_tenant_id() and a.agent_id = p_agent and a.status = 'active'
     and lower(trim(a.port)) = lower(trim(coalesce(p_port, '')))
     and a.valid_from <= p_on and (a.valid_to is null or a.valid_to >= p_on)
   order by a.valid_from desc limit 1 $$;
revoke all on function public.kl_agreement_on(uuid, text, date) from public, anon, authenticated;

-- Boxes of a booking by size ('20' / '40'), swapped and unallocated boxes left out
create or replace function public.kl_booking_box_counts(p_booking uuid, out n20 integer, out n40 integer)
language sql stable security definer set search_path to 'public' as $$
  select count(*) filter (where left(bc.size_group, 2) = '20')::int, count(*) filter (where left(bc.size_group, 2) <> '20')::int
    from public.booking_containers bc
   where bc.booking_id = p_booking and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated') $$;
revoke all on function public.kl_booking_box_counts(uuid) from public, anon, authenticated;

-- Ocean freight (sell) on a booking, in one currency, or null when there is none or it is in more than one currency
create or replace function public.kl_booking_ocean_freight(p_booking uuid, out amount numeric, out currency text)
language sql stable security definer set search_path to 'public' as $$
  select case when count(distinct coalesce(c.currency, 'USD')) = 1 then sum(c.amount) end,
         case when count(distinct coalesce(c.currency, 'USD')) = 1 then min(coalesce(c.currency, 'USD')) end
    from public.booking_charges c
   where c.booking_id = p_booking and c.type = 'sell' and c.charge_name ilike '%ocean freight%' $$;
revoke all on function public.kl_booking_ocean_freight(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Agreement functions (K16), Admin only
-- ---------------------------------------------------------------------------
-- Save a draft (new when p->>'id' is empty). Charges are replaced as a whole.
create or replace function public.kl_agreement_save(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_status text; v_ref text; r jsonb; i int := 0;
begin
  if not exists (select 1 from public.agents where id = (p ->> 'agent_id')::uuid and tenant_id = v_ten) then
    raise exception 'Choose an agent of this company.';
  end if;
  if coalesce(trim(p ->> 'port'), '') = '' then raise exception 'Choose the port this agreement is for.'; end if;
  if nullif(p ->> 'valid_from', '') is null then raise exception 'The agreement needs a start date.'; end if;
  if v_id is not null then
    select status into v_status from public.kl_agency_agreements where id = v_id and tenant_id = v_ten for update;
    if not found then raise exception 'Agreement not found.'; end if;
    if v_status <> 'draft' then raise exception 'Only a draft can be changed. Make a new version of an active agreement.'; end if;
    update public.kl_agency_agreements set
      agent_id = (p ->> 'agent_id')::uuid, port = trim(p ->> 'port'),
      valid_from = (p ->> 'valid_from')::date, valid_to = nullif(p ->> 'valid_to', '')::date,
      currency = coalesce(nullif(upper(trim(p ->> 'currency')), ''), 'USD'),
      commission_basis = nullif(p ->> 'commission_basis', ''), commission_value = nullif(p ->> 'commission_value', '')::numeric,
      commission_scope = coalesce(nullif(p ->> 'commission_scope', ''), 'canvassed_only'),
      own_handling_per_box = nullif(p ->> 'own_handling_per_box', '')::numeric,
      dnd_kinetic_share_pct = nullif(p ->> 'dnd_kinetic_share_pct', '')::numeric,
      free_days_dry = nullif(p ->> 'free_days_dry', '')::int, free_days_special = nullif(p ->> 'free_days_special', '')::int,
      payment_terms_days = nullif(p ->> 'payment_terms_days', '')::int,
      signed_copy_name = nullif(trim(p ->> 'signed_copy_name'), ''), note = nullif(trim(p ->> 'note'), ''),
      updated_at = now()
     where id = v_id;
  else
    perform pg_advisory_xact_lock(hashtext('kl_agency_ref:' || v_ten::text));
    select 'KL-AA-' || lpad((coalesce(max(nullif(regexp_replace(ref, '\D', '', 'g'), '')::int), 0) + 1)::text, 3, '0')
      into v_ref from public.kl_agency_agreements where tenant_id = v_ten;
    insert into public.kl_agency_agreements (tenant_id, ref, agent_id, port, valid_from, valid_to, currency, commission_basis, commission_value,
                                             commission_scope, own_handling_per_box, dnd_kinetic_share_pct, free_days_dry, free_days_special,
                                             payment_terms_days, signed_copy_name, note, replaces_id)
    values (v_ten, v_ref, (p ->> 'agent_id')::uuid, trim(p ->> 'port'), (p ->> 'valid_from')::date, nullif(p ->> 'valid_to', '')::date,
            coalesce(nullif(upper(trim(p ->> 'currency')), ''), 'USD'), nullif(p ->> 'commission_basis', ''), nullif(p ->> 'commission_value', '')::numeric,
            coalesce(nullif(p ->> 'commission_scope', ''), 'canvassed_only'), nullif(p ->> 'own_handling_per_box', '')::numeric,
            nullif(p ->> 'dnd_kinetic_share_pct', '')::numeric, nullif(p ->> 'free_days_dry', '')::int, nullif(p ->> 'free_days_special', '')::int,
            nullif(p ->> 'payment_terms_days', '')::int, nullif(trim(p ->> 'signed_copy_name'), ''), nullif(trim(p ->> 'note'), ''),
            nullif(p ->> 'replaces_id', '')::uuid)
    returning id into v_id;
  end if;
  if p ? 'charges' then
    delete from public.kl_agency_agreement_charges where agreement_id = v_id;
    for r in select * from jsonb_array_elements(coalesce(p -> 'charges', '[]'::jsonb)) loop
      continue when coalesce(trim(r ->> 'charge_name'), '') = '';
      i := i + 1;
      insert into public.kl_agency_agreement_charges (agreement_id, sort, charge_name, rate_20, rate_40, rate_text, currency, collected_by, kinetic_share_pct)
      values (v_id, i, trim(r ->> 'charge_name'), nullif(r ->> 'rate_20', '')::numeric, nullif(r ->> 'rate_40', '')::numeric,
              nullif(trim(r ->> 'rate_text'), ''), coalesce(nullif(upper(trim(r ->> 'currency')), ''), 'USD'),
              coalesce(nullif(r ->> 'collected_by', ''), 'agent'), coalesce(nullif(r ->> 'kinetic_share_pct', '')::numeric, 0));
    end loop;
  end if;
  return v_id;
end $$;

-- Make a draft the live agreement. An active agreement of the same agent and port that is still running ends the day before.
create or replace function public.kl_agreement_activate(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); a record;
begin
  select id, agent_id, port, valid_from, status, commission_basis into a from public.kl_agency_agreements where id = p_id and tenant_id = v_ten for update;
  if not found then raise exception 'Agreement not found.'; end if;
  if a.status <> 'draft' then raise exception 'Only a draft can be made active.'; end if;
  update public.kl_agency_agreements o set valid_to = a.valid_from - 1, ended_note = 'Replaced by the next version', updated_at = now()
   where o.tenant_id = v_ten and o.agent_id = a.agent_id and lower(trim(o.port)) = lower(trim(a.port)) and o.status = 'active'
     and o.valid_from < a.valid_from and (o.valid_to is null or o.valid_to >= a.valid_from);
  update public.kl_agency_agreements set status = 'active', updated_at = now() where id = p_id;  -- the exclusion constraint refuses any other overlap
exception when exclusion_violation then
  raise exception 'Another active agreement covers this agent, port and dates. End it first.';
end $$;

-- A change to an active agreement is a new version (a draft copy); old bookings keep the old one.
create or replace function public.kl_agreement_new_version(p_id uuid, p_from date) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_new uuid; p jsonb;
begin
  select jsonb_build_object('agent_id', agent_id, 'port', port, 'valid_from', p_from, 'valid_to', valid_to, 'currency', currency,
           'commission_basis', commission_basis, 'commission_value', commission_value, 'commission_scope', commission_scope,
           'own_handling_per_box', own_handling_per_box, 'dnd_kinetic_share_pct', dnd_kinetic_share_pct, 'free_days_dry', free_days_dry,
           'free_days_special', free_days_special, 'payment_terms_days', payment_terms_days, 'note', note, 'replaces_id', id,
           'charges', coalesce((select jsonb_agg(jsonb_build_object('charge_name', c.charge_name, 'rate_20', c.rate_20, 'rate_40', c.rate_40,
                      'rate_text', c.rate_text, 'currency', c.currency, 'collected_by', c.collected_by, 'kinetic_share_pct', c.kinetic_share_pct) order by c.sort)
                      from public.kl_agency_agreement_charges c where c.agreement_id = a.id), '[]'::jsonb))
    into p from public.kl_agency_agreements a where a.id = p_id and a.tenant_id = v_ten;
  if p is null then raise exception 'Agreement not found.'; end if;
  if p_from is null then raise exception 'The new version needs a start date.'; end if;
  v_new := public.kl_agreement_save(p);
  return v_new;
end $$;

-- End an active agreement early (with a reason), or throw away a draft.
create or replace function public.kl_agreement_end(p_id uuid, p_on date, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); a record;
begin
  select id, status, valid_from into a from public.kl_agency_agreements where id = p_id and tenant_id = v_ten for update;
  if not found then raise exception 'Agreement not found.'; end if;
  if a.status = 'draft' then delete from public.kl_agency_agreements where id = p_id; return; end if;
  if a.status <> 'active' then raise exception 'This agreement has already ended.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for ending the agreement.'; end if;
  if p_on is null or p_on < a.valid_from then raise exception 'The end date must be on or after the start date.'; end if;
  update public.kl_agency_agreements set status = 'terminated', valid_to = p_on, ended_note = trim(p_reason), updated_at = now() where id = p_id;
end $$;

-- Who canvassed a booking (commission goes to this agent). NVOCC writers may set it; it is not a money field.
create or replace function public.kl_set_canvassed_by(p_booking uuid, p_agent uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_mod text;
begin
  if not public.kl_tenant(v_ten) then raise exception 'This is a Kinetic feature.' using errcode = '42501'; end if;
  if not (public.is_admin() or public.can_write_nvocc()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select module into v_mod from public.bookings where id = p_booking and tenant_id = v_ten for update;
  if not found or v_mod <> 'nvocc' then raise exception 'Booking not found.'; end if;
  if p_agent is not null and not exists (select 1 from public.agents where id = p_agent and tenant_id = v_ten) then raise exception 'Agent not found.'; end if;
  update public.bookings set canvassed_by_agent_id = p_agent where id = p_booking;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Settlement functions (K17), Admin only
-- ---------------------------------------------------------------------------
create or replace function public.kl_settlement_open(p_agent uuid, p_month date) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_m date := date_trunc('month', p_month)::date; v_id uuid; v_code text; v_cur text;
begin
  select id into v_id from public.kl_settlements where tenant_id = v_ten and agent_id = p_agent and month = v_m;
  if v_id is not null then return v_id; end if;
  select upper(coalesce(nullif(regexp_replace(code, '[^A-Za-z0-9]', '', 'g'), ''), left(regexp_replace(name, '[^A-Za-z]', '', 'g'), 2)))
    into v_code from public.agents where id = p_agent and tenant_id = v_ten;
  if v_code is null then raise exception 'Agent not found.'; end if;
  select a.currency into v_cur from public.kl_agency_agreements a
   where a.tenant_id = v_ten and a.agent_id = p_agent and a.status in ('active', 'terminated')
     and a.valid_from <= (v_m + interval '1 month - 1 day')::date and (a.valid_to is null or a.valid_to >= v_m)
   order by a.valid_from desc limit 1;
  insert into public.kl_settlements (tenant_id, agent_id, month, ref, currency)
  values (v_ten, p_agent, v_m, v_code || '-SOA-' || to_char(v_m, 'YYMM'), coalesce(v_cur, 'USD'))
  on conflict (tenant_id, agent_id, month) do nothing
  returning id into v_id;
  if v_id is null then select id into v_id from public.kl_settlements where tenant_id = v_ten and agent_id = p_agent and month = v_m; end if;
  return v_id;
end $$;

-- Post one line; the event key makes a second call a no-op (also after the Admin took the line off).
create or replace function public.kl_settlement_post(p_settlement uuid, p_booking uuid, p_kind text, p_side text, p_what text,
       p_collected numeric, p_kinetic numeric, p_agent numeric, p_key text, p_flag boolean) returns void
language sql security definer set search_path to 'public' as $$
  insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, what, agent_collected, kinetic_due, agent_due, event_key, flagged_no_rate)
  select s.tenant_id, s.id, p_booking, p_kind, p_side, p_what, p_collected, p_kinetic, p_agent, p_key, p_flag
    from public.kl_settlements s where s.id = p_settlement
  on conflict (tenant_id, event_key) where event_key is not null do nothing $$;
revoke all on function public.kl_settlement_post(uuid, uuid, text, text, text, numeric, numeric, numeric, text, boolean) from public, anon, authenticated;

-- Build (or top up) a draft month from the bookings and the agreements. Returns the number of lines added.
--   commission       canvassed bookings (or every booking at the port when the agreement says so), month of ETD; side = the booking's direction
--   freight_collect  Collect bookings at the agent's POD: the agent collects the ocean freight for Kinetic, month of ETA
--   local_charge     agreement charges with a Kinetic share (collected by the agent) or an agent share (collected by Kinetic), month of ETA
--   handling         Kinetic's own bookings (not canvassed by this agent) at the agent's POD, per box, month of ETA
--   destination detention is typed by the Admin from the agent's report (dnd_share), Kinetic's share from the agreement
-- No agreement, no rate, a tariff rate or another currency: the line is flagged with no amount, for the Admin to price.
create or replace function public.kl_settlement_build(p_settlement uuid) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); s record; b record; a record; c record; v_before int; v_after int;
        v_from date; v_to date; v_amt numeric; v_of record; v_n record; v_coll numeric; v_flag boolean; v_what text;
begin
  select id, agent_id, month, currency, status into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status <> 'draft' then raise exception 'Only a draft statement can be built.'; end if;
  v_from := s.month; v_to := (s.month + interval '1 month - 1 day')::date;
  select count(*) into v_before from public.kl_settlement_lines where settlement_id = s.id;

  -- commission
  for b in
    select x.id, x.booking_ref, x.pol, x.pod, x.etd::date as etd, x.direction, x.canvassed_by_agent_id from public.bookings x
     where x.tenant_id = v_ten and x.module = 'nvocc' and not x.cancelled and not coalesce(x.voided, false)
       and x.etd::date between v_from and v_to
       and (x.canvassed_by_agent_id = s.agent_id
            or exists (select 1 from public.kl_agency_agreements g where g.tenant_id = v_ten and g.agent_id = s.agent_id and g.status = 'active'
                        and g.commission_scope = 'all_port_bookings' and lower(trim(g.port)) in (lower(trim(coalesce(x.pol, ''))), lower(trim(coalesce(x.pod, ''))))
                        and g.valid_from <= x.etd::date and (g.valid_to is null or g.valid_to >= x.etd::date)))
  loop
    select g.id, g.port, g.commission_basis, g.commission_value, g.commission_scope into a from public.kl_agency_agreements g
     where g.id = coalesce(public.kl_agreement_on(s.agent_id, b.pol, b.etd), public.kl_agreement_on(s.agent_id, b.pod, b.etd));
    if a.id is null or a.commission_basis is null or (b.canvassed_by_agent_id is distinct from s.agent_id and a.commission_scope <> 'all_port_bookings') then
      continue when b.canvassed_by_agent_id is distinct from s.agent_id;
      perform public.kl_settlement_post(s.id, b.id, 'commission', coalesce(b.direction, 'Export'), 'Agency commission: no agreement or no commission terms', null, null, null, 'commission:' || b.id, true);
      continue;
    end if;
    v_flag := false;
    if a.commission_basis = 'pct_ocean_freight' then
      select * into v_of from public.kl_booking_ocean_freight(b.id);
      if v_of.amount is null or v_of.currency <> s.currency then
        v_amt := null; v_flag := true; v_what := format('Agency commission %s%% of ocean freight (no ocean freight in %s on the booking)', a.commission_value, s.currency);
      else
        v_amt := round(v_of.amount * a.commission_value / 100, 2); v_what := format('Agency commission %s%% of %s %s', a.commission_value, s.currency, to_char(v_of.amount, 'FM999,999,990.00'));
      end if;
    elsif a.commission_basis = 'per_box' then
      select * into v_n from public.kl_booking_box_counts(b.id);
      v_amt := (v_n.n20 + v_n.n40) * a.commission_value; v_what := format('Agency commission %s × %s %s per box', v_n.n20 + v_n.n40, s.currency, a.commission_value);
      if v_n.n20 + v_n.n40 = 0 then v_amt := null; v_flag := true; end if;
    else
      v_amt := a.commission_value; v_what := format('Agency commission %s %s per BL', s.currency, a.commission_value);
    end if;
    perform public.kl_settlement_post(s.id, b.id, 'commission', coalesce(b.direction, 'Export'), v_what, null, null, v_amt, 'commission:' || b.id, v_flag);
  end loop;

  -- the agent's POD: freight collect, local charges, handling
  for b in
    select x.id, x.booking_ref, x.pod, coalesce(x.eta, x.etd)::date as d, x.freight_terms, x.canvassed_by_agent_id from public.bookings x
     where x.tenant_id = v_ten and x.module = 'nvocc' and not x.cancelled and not coalesce(x.voided, false)
       and x.pod_agent_id = s.agent_id and coalesce(x.eta, x.etd)::date between v_from and v_to
  loop
    a := null;
    select g.id, g.own_handling_per_box into a from public.kl_agency_agreements g where g.id = public.kl_agreement_on(s.agent_id, b.pod, b.d);
    select * into v_n from public.kl_booking_box_counts(b.id);

    if b.freight_terms = 'Collect' then
      select * into v_of from public.kl_booking_ocean_freight(b.id);
      if v_of.amount is null or v_of.currency <> s.currency then
        perform public.kl_settlement_post(s.id, b.id, 'freight_collect', 'Import', 'Freight collect (no ocean freight in ' || s.currency || ' on the booking)', null, null, null, 'freight:' || b.id, true);
      else
        perform public.kl_settlement_post(s.id, b.id, 'freight_collect', 'Import', format('Freight collect %s %s', s.currency, to_char(v_of.amount, 'FM999,999,990.00')),
                                          v_of.amount, v_of.amount, null, 'freight:' || b.id, false);
      end if;
    end if;

    if a.id is null then
      perform public.kl_settlement_post(s.id, b.id, 'local_charge', 'Import', 'Local charges at ' || coalesce(b.pod, 'the port') || ': no agreement on this date', null, null, null, 'local:' || b.id, true);
    else
      for c in select ch.id, ch.charge_name, ch.rate_20, ch.rate_40, ch.rate_text, ch.currency, ch.collected_by, ch.kinetic_share_pct
                 from public.kl_agency_agreement_charges ch where ch.agreement_id = a.id order by ch.sort loop
        continue when (c.collected_by = 'agent' and c.kinetic_share_pct = 0) or (c.collected_by = 'kinetic' and c.kinetic_share_pct = 100);
        v_coll := case when c.rate_text is null and (v_n.n20 = 0 or c.rate_20 is not null) and (v_n.n40 = 0 or c.rate_40 is not null)
                       then coalesce(c.rate_20, 0) * v_n.n20 + coalesce(c.rate_40, 0) * v_n.n40 end;
        v_flag := v_coll is null or c.currency <> s.currency or v_n.n20 + v_n.n40 = 0;
        if c.collected_by = 'agent' then
          v_what := format('%s share %s%% of %s %s', c.charge_name, c.kinetic_share_pct, c.currency, coalesce(to_char(v_coll, 'FM999,999,990.00'), coalesce(c.rate_text, 'no rate')));
          perform public.kl_settlement_post(s.id, b.id, 'local_charge', 'Import', v_what,
            case when v_flag then null else v_coll end, case when v_flag then null else round(v_coll * c.kinetic_share_pct / 100, 2) end, null,
            'local:' || b.id || ':' || c.id, v_flag);
        else
          v_what := format('%s agent share %s%% of %s %s', c.charge_name, 100 - c.kinetic_share_pct, c.currency, coalesce(to_char(v_coll, 'FM999,999,990.00'), coalesce(c.rate_text, 'no rate')));
          perform public.kl_settlement_post(s.id, b.id, 'local_charge', 'Import', v_what, null, null,
            case when v_flag then null else round(v_coll * (100 - c.kinetic_share_pct) / 100, 2) end, 'local:' || b.id || ':' || c.id, v_flag);
        end if;
      end loop;
      if a.own_handling_per_box is not null and b.canvassed_by_agent_id is distinct from s.agent_id and v_n.n20 + v_n.n40 > 0 then
        perform public.kl_settlement_post(s.id, b.id, 'handling', 'Import', format('Handling commission %s × %s %s', v_n.n20 + v_n.n40, s.currency, a.own_handling_per_box),
                                          null, null, (v_n.n20 + v_n.n40) * a.own_handling_per_box, 'handling:' || b.id, false);
      end if;
    end if;
  end loop;

  select count(*) into v_after from public.kl_settlement_lines where settlement_id = s.id;
  return v_after - v_before;
end $$;

-- A line typed by the Admin (agent's report of destination detention, an agent invoice, a correction from last month).
-- For dnd_share with no Kinetic due given, the agreement's D&D share works it out.
create or replace function public.kl_settlement_add_line(p_settlement uuid, p_booking uuid, p_kind text, p_side text, p_what text,
       p_collected numeric, p_kinetic numeric, p_agent numeric) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); s record; v_id uuid; v_pct numeric; v_pod text; v_d date;
begin
  select id, agent_id, status, month into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status <> 'draft' then raise exception 'Lines can only be added to a draft. A correction after it is finalised goes into next month.'; end if;
  if coalesce(trim(p_what), '') = '' then raise exception 'Say what the line is for.'; end if;
  if p_kind not in ('dnd_share', 'manual') then raise exception 'Only detention shares and manual lines are typed.'; end if;
  if p_booking is not null and not exists (select 1 from public.bookings where id = p_booking and tenant_id = v_ten) then raise exception 'Booking not found.'; end if;
  if p_kind = 'dnd_share' and p_kinetic is null and p_collected is not null then
    select pod, coalesce(eta, etd)::date into v_pod, v_d from public.bookings where id = p_booking;
    select dnd_kinetic_share_pct into v_pct from public.kl_agency_agreements
     where id = public.kl_agreement_on(s.agent_id, v_pod, coalesce(v_d, s.month));
    if v_pct is null then raise exception 'No D&D share on the agreement for this booking: type Kinetic''s due.'; end if;
    p_kinetic := round(p_collected * v_pct / 100, 2);
  end if;
  if coalesce(p_collected, p_kinetic, p_agent) is null then raise exception 'Type at least one amount.'; end if;
  insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, what, agent_collected, kinetic_due, agent_due)
  values (v_ten, s.id, p_booking, p_kind, coalesce(p_side, 'Import'), trim(p_what), p_collected, p_kinetic, p_agent) returning id into v_id;
  return v_id;
end $$;

-- Price a flagged line, or correct one, while the month is a draft; or take it off / put it back.
create or replace function public.kl_settlement_set_line(p_line uuid, p_collected numeric, p_kinetic numeric, p_agent numeric, p_removed boolean default false) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_status text;
begin
  select s.status into v_status from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id
   where l.id = p_line and l.tenant_id = v_ten for update of l;
  if not found then raise exception 'Line not found.'; end if;
  if v_status <> 'draft' then raise exception 'Lines can only change while the statement is a draft (or by accepting a dispute).'; end if;
  if not coalesce(p_removed, false) and coalesce(p_collected, p_kinetic, p_agent) is null then raise exception 'Type at least one amount, or take the line off.'; end if;
  update public.kl_settlement_lines set agent_collected = p_collected, kinetic_due = p_kinetic, agent_due = p_agent,
         flagged_no_rate = false, removed = coalesce(p_removed, false)
   where id = p_line;
end $$;

-- Send to the agent: no flagged line may be left (never billed at zero). The portal (P9) shows it to the agent.
create or replace function public.kl_settlement_send(p_settlement uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_status text;
begin
  select status into v_status from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if v_status <> 'draft' then raise exception 'This statement has already been sent.'; end if;
  if exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed and flagged_no_rate) then
    raise exception 'Price or take off the red lines (no agreement or no rate) before sending.';
  end if;
  if not exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed) then raise exception 'The statement has no lines.'; end if;
  update public.kl_settlements set status = 'sent', sent_at = now(), sent_by = auth.uid() where id = p_settlement;
end $$;

-- The agent's answer on a line: from the agent portal (P9, its own agent only) or typed by the Admin from the agent's mail.
create or replace function public.kl_settlement_agent_answer(p_line uuid, p_agreed boolean, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare l record;
begin
  select x.id, x.tenant_id, s.agent_id, s.status into l from public.kl_settlement_lines x join public.kl_settlements s on s.id = x.settlement_id
   where x.id = p_line for update of x;
  if not found then raise exception 'Line not found.'; end if;
  if not public.kl_tenant(l.tenant_id) or l.tenant_id <> public.auth_tenant_id() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not (public.kl_sees_profit() or public.portal_agent_id() = l.agent_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if l.status <> 'sent' then raise exception 'Only a statement that has been sent and is not finalised can be answered.'; end if;
  if not p_agreed and coalesce(trim(p_note), '') = '' then raise exception 'Say what is wrong with the line.'; end if;
  update public.kl_settlement_lines set agent_says = case when p_agreed then 'agreed' else 'disputed' end,
         dispute_note = case when p_agreed then dispute_note else trim(p_note) end,
         dispute_at = case when p_agreed then dispute_at else now() end
   where id = p_line;
end $$;

-- Admin on a disputed line: reply with Kinetic's evidence (stays disputed until the agent agrees), or accept and re-issue
-- with the corrected amounts (the line goes back to the agent as pending).
create or replace function public.kl_settlement_reply(p_line uuid, p_reply text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin();
begin
  if coalesce(trim(p_reply), '') = '' then raise exception 'Type the reply.'; end if;
  update public.kl_settlement_lines l set admin_reply = trim(p_reply), replied_at = now()
    from public.kl_settlements s
   where l.id = p_line and l.tenant_id = v_ten and s.id = l.settlement_id and s.status = 'sent' and l.agent_says = 'disputed';
  if not found then raise exception 'Only a disputed line of a sent statement can be answered.'; end if;
end $$;

create or replace function public.kl_settlement_accept_dispute(p_line uuid, p_collected numeric, p_kinetic numeric, p_agent numeric, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin();
begin
  if coalesce(p_collected, p_kinetic, p_agent) is null then raise exception 'Type the corrected amounts.'; end if;
  update public.kl_settlement_lines l set agent_collected = p_collected, kinetic_due = p_kinetic, agent_due = p_agent,
         agent_says = 'pending', admin_reply = coalesce(nullif(trim(p_note), ''), 'Accepted and re-issued'), replied_at = now()
    from public.kl_settlements s
   where l.id = p_line and l.tenant_id = v_ten and s.id = l.settlement_id and s.status = 'sent' and l.agent_says = 'disputed';
  if not found then raise exception 'Only a disputed line of a sent statement can be accepted.'; end if;
end $$;

-- Finalise: no open dispute. Lines are locked from here; a correction goes into next month.
create or replace function public.kl_settlement_finalise(p_settlement uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_status text;
begin
  select status into v_status from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if v_status <> 'sent' then raise exception 'Send the statement to the agent before finalising it.'; end if;
  if exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed and agent_says = 'disputed') then
    raise exception 'Settle the disputed lines first: reply until the agent agrees, or accept and re-issue.';
  end if;
  update public.kl_settlements set status = 'finalised', finalised_at = now(), finalised_by = auth.uid() where id = p_settlement;
end $$;

create or replace function public.kl_settlement_record_payment(p_settlement uuid, p_amount numeric, p_on date, p_ref text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin(); v_status text;
begin
  select status into v_status from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if v_status <> 'finalised' then raise exception 'Finalise the statement before recording the payment.'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Type the amount paid.'; end if;
  if p_on is null then raise exception 'Type the date of the payment.'; end if;
  update public.kl_settlements set status = 'settled', settled_at = now(), paid_amount = p_amount, paid_on = p_on, paid_ref = nullif(trim(p_ref), '')
   where id = p_settlement;
end $$;

-- Totals of one statement (lines taken off are left out). net > 0: the agent owes Kinetic.
create or replace function public.kl_settlement_totals(p_settlement uuid, out kinetic_due numeric, out agent_due numeric, out net numeric,
       out lines integer, out flagged integer, out disputed integer, out agreed integer)
language sql stable security definer set search_path to 'public' as $$
  select coalesce(sum(l.kinetic_due), 0), coalesce(sum(l.agent_due), 0), coalesce(sum(l.kinetic_due), 0) - coalesce(sum(l.agent_due), 0),
         count(*)::int, count(*) filter (where l.flagged_no_rate)::int, count(*) filter (where l.agent_says = 'disputed')::int,
         count(*) filter (where l.agent_says = 'agreed')::int
    from public.kl_settlement_lines l
   where l.settlement_id = p_settlement and not l.removed and public.kl_sees_profit()
     and l.tenant_id = public.auth_tenant_id() $$;

-- The K17 list: every statement with its totals (Admin only)
create or replace function public.kl_settlement_list() returns table (id uuid, agent_id uuid, agent_name text, month date, ref text, currency text,
       status text, kinetic_due numeric, agent_due numeric, net numeric, lines integer, flagged integer, disputed integer, paid_amount numeric)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin();
begin
  return query
  select s.id, s.agent_id, a.name, s.month, s.ref, s.currency, s.status, t.kinetic_due, t.agent_due, t.net, t.lines, t.flagged, t.disputed, s.paid_amount
    from public.kl_settlements s join public.agents a on a.id = s.agent_id
    cross join lateral public.kl_settlement_totals(s.id) t
   where s.tenant_id = v_ten
   order by s.month desc, a.name;
end $$;

-- ---------------------------------------------------------------------------
-- 8. K18: the agents list for Kinetic. Staff get it too, without terms or money (open SOA is null unless Admin).
-- ---------------------------------------------------------------------------
create or replace function public.kl_agents_overview() returns table (agent_id uuid, kl_role text, ports text[], agreement_ref text,
       agreement_status text, agreement_ends date, portal_users integer, boxes_at_port integer, open_soa numeric, open_soa_currency text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_admin boolean := public.kl_sees_profit();
begin
  if not public.kl_tenant(v_ten) then raise exception 'This is a Kinetic feature.' using errcode = '42501'; end if;
  if not (v_admin or public.can_read_nvocc() or public.can('agents.list.view')) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  select a.id, a.kl_role, a.ports_covered,
         g.ref, case when g.id is null then null when g.status = 'active' and g.valid_to < current_date then 'expired' else g.status end, g.valid_to,
         (select count(*)::int from public.portal_accounts p where p.agent_id = a.id and p.tenant_id = v_ten),
         (select count(*)::int from public.containers c
           where c.tenant_id = v_ten and lower(trim(coalesce(nullif(c.current_port, ''), c.port, ''))) = any (select lower(trim(x)) from unnest(a.ports_covered) x)),
         case when v_admin then (select sum(t.net) from public.kl_settlements s cross join lateral public.kl_settlement_totals(s.id) t
                                  where s.agent_id = a.id and s.tenant_id = v_ten and s.status <> 'settled') end,
         case when v_admin then (select min(s.currency) from public.kl_settlements s where s.agent_id = a.id and s.tenant_id = v_ten and s.status <> 'settled') end
    from public.agents a
    left join lateral (select g2.id, g2.ref, g2.status, g2.valid_to from public.kl_agency_agreements g2
                        where g2.agent_id = a.id and g2.tenant_id = v_ten
                        order by (g2.status = 'active' and g2.valid_from <= current_date and (g2.valid_to is null or g2.valid_to >= current_date)) desc,
                                 (g2.status = 'draft') desc, g2.valid_from desc limit 1) g on true
   where a.tenant_id = v_ten;
end $$;

-- Set an agent's role (Admin)
create or replace function public.kl_set_agent_role(p_agent uuid, p_role text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kl_agency_admin();
begin
  if p_role is not null and p_role not in ('nvocc', 'forwarding', 'both') then raise exception 'Role must be NVOCC agent, forwarding agent or both.'; end if;
  update public.agents set kl_role = p_role where id = p_agent and tenant_id = v_ten;
  if not found then raise exception 'Agent not found.'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'kl_agreement_save(jsonb)', 'kl_agreement_activate(uuid)', 'kl_agreement_new_version(uuid, date)', 'kl_agreement_end(uuid, date, text)',
    'kl_set_canvassed_by(uuid, uuid)', 'kl_settlement_open(uuid, date)', 'kl_settlement_build(uuid)',
    'kl_settlement_add_line(uuid, uuid, text, text, text, numeric, numeric, numeric)', 'kl_settlement_set_line(uuid, numeric, numeric, numeric, boolean)',
    'kl_settlement_send(uuid)', 'kl_settlement_agent_answer(uuid, boolean, text)', 'kl_settlement_reply(uuid, text)',
    'kl_settlement_accept_dispute(uuid, numeric, numeric, numeric, text)', 'kl_settlement_finalise(uuid)',
    'kl_settlement_record_payment(uuid, numeric, date, text)', 'kl_settlement_totals(uuid)', 'kl_settlement_list()',
    'kl_agents_overview()', 'kl_set_agent_role(uuid, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;
