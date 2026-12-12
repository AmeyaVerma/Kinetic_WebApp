-- 006  Agency agreements and agent SOA for NVOCC agents
-- Screens: K16 Agency agreements, K17 Agent settlement, K18 Agents, P04 agent monthly statement
-- DRAFT. Dry-run locally only. Needs btree_gist (created in 002).
--
-- Reuse, don't rebuild: the live DB already has the RKS SOA engine
--   soa_agreements (agent, port, validity) + soa_agreement_rates (charge x box rate) + soa_agreement_dd (free days, rate)
--   soa_months (one statement per agent per month, opening balance, net payable, status)
--   soa_lines (section, kind, charge, container, billed_usd, agreed_usd, status, source, source_ref ...)
-- RKS fills soa_lines from uploaded agent SOAs. Kinetic fills them from its own bookings and box events.
-- These drafts only ADD columns and one helper; nothing existing is renamed or dropped.
-- All of it is Admin only (live policy: acc_gate('soa.page.view', admin)); staff never see it.

-- ---------------------------------------------------------------------------
-- 1. Agreement header: Kinetic fields
-- ---------------------------------------------------------------------------
alter table public.soa_agreements
  add column if not exists roles            text[] not null default '{}',  -- forwarding, port_agent, canvassing
  add column if not exists status           text,                          -- null on old RKS rows; Kinetic sets draft|active|expired|terminated
  add column if not exists currency         text not null default 'USD',
  add column if not exists commission_basis text,                          -- decision 1 (11 Dec): set per agreement, no default: 'pct_ocean_freight' | 'per_box' | 'per_bl'
  add column if not exists commission_value numeric,                       -- e.g. 2.5 (%), or USD per box / BL
  add column if not exists commission_scope text,                          -- set per agreement: 'canvassed_only' or 'all_port_bookings'
  add column if not exists dnd_kinetic_share_pct numeric check (dnd_kinetic_share_pct is null or dnd_kinetic_share_pct between 0 and 100),
  add column if not exists payment_terms_days integer,
  add column if not exists signed_copy_path text;
do $$ begin
  alter table public.soa_agreements add constraint soa_agreements_status_chk
    check (status is null or status in ('draft','active','expired','terminated'));
exception when duplicate_object or duplicate_table then null; end $$;
-- One live agreement per agent and port for any date (edge case: two agreements overlap)
do $$ begin
  alter table public.soa_agreements add constraint soa_agreements_no_overlap exclude using gist
    (tenant_id with =, agent_id with =, port with =, daterange(valid_from, coalesce(valid_to, 'infinity'::date), '[]') with &&)
    where (status = 'active');
exception when duplicate_object or duplicate_table then null; end $$;

-- ---------------------------------------------------------------------------
-- 2. Agreement lines: who collects each local charge and the agent's share
-- ---------------------------------------------------------------------------
alter table public.soa_agreement_rates
  add column if not exists side            text,       -- 'origin' | 'destination' | 'freight' | 'equipment'
  add column if not exists collected_by    text,       -- 'agent' | 'kinetic'
  add column if not exists agent_share_pct numeric check (agent_share_pct is null or agent_share_pct between 0 and 100),
  add column if not exists currency        text not null default 'USD',
  add column if not exists basis           text;       -- 'per_box' | 'per_bl' | 'per_booking'

-- ---------------------------------------------------------------------------
-- 3. Bookings: which agent canvassed it (commission), separate from the POD agent who handles it
-- ---------------------------------------------------------------------------
alter table public.bookings add column if not exists canvassed_by_agent_id uuid references public.agents(id);

-- ---------------------------------------------------------------------------
-- 4. SOA lines generated from Kinetic events
-- ---------------------------------------------------------------------------
alter table public.soa_lines
  add column if not exists booking_id       uuid references public.bookings(id),
  add column if not exists source_event_key text,                -- e.g. 'commission:<booking id>', 'dnd_share:<dnd_billing id>'
  add column if not exists flagged_no_rate  boolean not null default false;   -- no agreement covered it: Admin must price it
create unique index if not exists soa_lines_event_once on public.soa_lines (tenant_id, source_event_key) where source_event_key is not null;

-- The live agreement for an agent at a port on a date
create or replace function public.kl_agreement_for(p_agent uuid, p_port text, p_on date) returns uuid
language sql stable security definer set search_path to 'public' as $$
  select a.id from public.soa_agreements a
   where a.tenant_id = public.auth_tenant_id() and a.agent_id = p_agent and a.port = coalesce(p_port, a.port)
     and a.status = 'active' and a.valid_from <= p_on and (a.valid_to is null or a.valid_to >= p_on)
   order by (a.port = p_port) desc, a.valid_from desc limit 1 $$;

-- Post one line to the agent's open statement for that month. Safe to call twice: the event key makes it a no-op.
create or replace function public.kl_post_soa_line(p_agent uuid, p_booking uuid, p_event_key text, p_on date,
       p_section text, p_kind text, p_charge text, p_container_no text, p_amount_usd numeric, p_note text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_month uuid; v_id uuid; v_ref text; v_port text; v_agr uuid;
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select booking_ref, pod into v_ref, v_port from public.bookings where id = p_booking;
  v_agr := public.kl_agreement_for(p_agent, v_port, p_on);
  select id into v_month from public.soa_months
   where tenant_id = public.auth_tenant_id() and agent_id = p_agent and month = date_trunc('month', p_on)::date;
  if v_month is null then
    insert into public.soa_months (tenant_id, agent_id, month, status, currency)
    values (public.auth_tenant_id(), p_agent, date_trunc('month', p_on)::date, 'Open', 'USD') returning id into v_month;
  end if;
  insert into public.soa_lines (tenant_id, month_id, agent_id, booking_id, source_event_key, section, kind, charge,
                                container_no, agreed_usd, status, source, line_date, port, bl_no, note, flagged_no_rate)
  values (public.auth_tenant_id(), v_month, p_agent, p_booking, p_event_key, p_section, p_kind, p_charge,
          p_container_no, p_amount_usd, 'open', 'kinetic_auto', p_on, v_port, v_ref, p_note, v_agr is null or p_amount_usd is null)
  on conflict (tenant_id, source_event_key) where source_event_key is not null do nothing
  returning id into v_id;
  return v_id;   -- null when the line was already posted
end $$;
grant execute on function public.kl_post_soa_line(uuid, uuid, text, date, text, text, text, text, numeric, text) to authenticated;

-- Commission for a canvassed booking. Decision 1 (11 Dec): basis, value and scope come from each agreement.
-- Agreements with commission_scope = 'all_port_bookings' post the same line for every booking at that port (to build the same way).
-- Ocean freight comes from the live booking_charges table (Admin only), type 'sell'.
create or replace function public.kl_post_commission(p_booking uuid) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; a public.soa_agreements%rowtype; v_of numeric; v_amt numeric; v_boxes int;
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id();
  if not found or b.canvassed_by_agent_id is null then return null; end if;
  select * into a from public.soa_agreements where id = coalesce(
      public.kl_agreement_for(b.canvassed_by_agent_id, b.pol, coalesce(b.etd::date, current_date)),
      public.kl_agreement_for(b.canvassed_by_agent_id, b.pod, coalesce(b.etd::date, current_date)));
  if not found or a.commission_basis is null then
    return public.kl_post_soa_line(b.canvassed_by_agent_id, b.id, 'commission:' || b.id, coalesce(b.etd::date, current_date),
             'Commission', 'commission', 'Agency commission', null, null, 'No agreement or no commission terms: Admin to price');
  end if;
  if a.commission_basis = 'pct_ocean_freight' then
    execute $q$ select coalesce(sum(amount), 0) from public.booking_charges
                 where booking_id = $1 and type = 'sell' and charge_name ilike '%ocean freight%' $q$ into v_of using b.id;
    v_amt := round(v_of * a.commission_value / 100, 2);
  elsif a.commission_basis = 'per_box' then
    select count(*) into v_boxes from public.booking_containers where booking_id = b.id and release_reason is distinct from 'swapped';
    v_amt := v_boxes * a.commission_value;
  else
    v_amt := a.commission_value;
  end if;
  return public.kl_post_soa_line(b.canvassed_by_agent_id, b.id, 'commission:' || b.id, coalesce(b.etd::date, current_date),
           'Commission', 'commission', 'Agency commission', null, v_amt, a.commission_basis || ' ' || a.commission_value);
end $$;
grant execute on function public.kl_post_commission(uuid) to authenticated;

-- Other SOA line events to build the same way (see the spec, section "Agent SOA"):
--   local charge collected by agent on Kinetic's behalf   key 'local:<booking>:<charge>'      Kinetic is owed (collected - agent share)
--   local charge collected by Kinetic for the agent       key 'local:<booking>:<charge>'      agent is owed its share
--   detention collected by agent at POD                   key 'dnd_share:<dnd_billing id>'    Kinetic owed (amount x Kinetic share %)
--   handling fee per box moved at the agent's port        key 'handling:<container_event id>'
--   agent invoice to Kinetic (repairs, trucking)          key 'agent_inv:<agent invoice no>'
-- Agents confirm or dispute lines on P04 (portal RPCs in 007). Admin settles in K17.
