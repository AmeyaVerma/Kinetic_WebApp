-- RKS Phase 9: Statement of Account (SOA) per agent per month, and the SOA reports. ADMIN ONLY.
-- Nothing here is writable directly: every change goes through a function that checks the role (Admin) and the company, and a month that is Final is locked by the database.
-- Everything is USD. Lines are pulled from the agent's bookings (Rates and invoices), the agent's bills, and the detention / demurrage tab; the Admin can add manual lines.

create or replace function public.soa_admin() returns void language plpgsql stable security definer set search_path to 'public' as $fn$
begin
  if public.auth_role() <> 'admin' then raise exception 'The Statement of Account is for Admins only.' using errcode = 'insufficient_privilege'; end if;
end $fn$;
revoke all on function public.soa_admin() from public, anon;
grant execute on function public.soa_admin() to authenticated;

create or replace function public.soa_feet(p text) returns text language sql immutable as $$
  select case when p ~ '^\s*40' then '40' when p ~ '^\s*20' then '20' else null end
$$;

------------------------------------------------------------ agreements (one per agent at a time; a new one when rates change, the old kept)
create table if not exists public.soa_agreements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete restrict,
  ref text not null,
  valid_from date not null,
  valid_to date,
  created_by text,
  created_at timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from),
  unique (tenant_id, agent_id, ref)
);
create table if not exists public.soa_agreement_rates (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.soa_agreements(id) on delete cascade,
  charge_name text not null,
  item_id uuid,
  container text not null check (container in ('20', '40')),
  rate numeric(14,2) not null check (rate >= 0)
);
create table if not exists public.soa_agreement_dd (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.soa_agreements(id) on delete cascade,
  container text not null check (container in ('20', '40')),
  free_days integer not null check (free_days >= 0),
  rate_per_day numeric(14,2) not null check (rate_per_day >= 0),
  unique (agreement_id, container)
);

------------------------------------------------------------ the monthly record
create table if not exists public.soa_months (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  status text not null default 'Draft' check (status in ('Draft', 'Final')),
  opening_balance numeric(14,2),
  opening_typed boolean not null default false,
  net_payable numeric(14,2),
  finalised_by text,
  finalised_at timestamptz,
  created_by text,
  created_at timestamptz not null default now(),
  unique (tenant_id, agent_id, month)
);

create table if not exists public.soa_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  month_id uuid not null references public.soa_months(id) on delete cascade,
  agent_id uuid not null,
  ff_shipment_id uuid references public.ff_shipments(id) on delete set null,
  section text not null check (section in ('A', 'B', 'C', 'D', 'E')),
  kind text not null check (kind in ('collection', 'expense')),
  charge text not null,
  container text check (container in ('20', '40')),
  qty numeric(14,3) not null default 1,
  billed_usd numeric(14,2) not null,
  agreed_usd numeric(14,2),
  status text not null check (status in ('Matching', 'Above agreed', 'No agreed rate')),
  source text not null check (source in ('booking', 'invoice', 'bill', 'dd', 'manual')),
  source_ref uuid,
  note text,
  moved_from text,
  created_at timestamptz not null default now(),
  unique (month_id, source, source_ref)
);
create index if not exists soa_lines_month_idx on public.soa_lines (month_id);

create table if not exists public.soa_dd (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  month_id uuid not null references public.soa_months(id) on delete cascade,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  container_id uuid not null references public.ff_containers(id) on delete cascade,
  container_no text not null,
  container text check (container in ('20', '40')),
  free_days integer,
  days_used integer,
  rate_per_day numeric(14,2),
  amount numeric(14,2),
  unique (month_id, container_id)
);

-- the agent's own bills (an agent must be linked to its party first: the link, never the name, ties a bill to the agent)
create table if not exists public.soa_agent_bills (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete restrict,
  party_id uuid not null,
  ff_shipment_id uuid references public.ff_shipments(id) on delete set null,
  bill_no text not null,
  bill_date date not null,
  charge text not null default 'Agent bill',
  container text check (container in ('20', '40')),
  qty numeric(14,3) not null default 1,
  amount_usd numeric(14,2) not null check (amount_usd >= 0),
  note text,
  created_by text,
  created_at timestamptz not null default now(),
  unique (tenant_id, agent_id, bill_no)
);

-- read: Admin of the same company only. No direct writes exist for anybody.
do $do$
declare t text;
begin
  foreach t in array array['soa_agreements', 'soa_agreement_rates', 'soa_agreement_dd', 'soa_months', 'soa_lines', 'soa_dd', 'soa_agent_bills'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "soa admin read" on public.%I', t);
  end loop;
end $do$;
create policy "soa admin read" on public.soa_agreements for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
create policy "soa admin read" on public.soa_months for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
create policy "soa admin read" on public.soa_lines for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
create policy "soa admin read" on public.soa_dd for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
create policy "soa admin read" on public.soa_agent_bills for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
create policy "soa admin read" on public.soa_agreement_rates for select
  using (exists (select 1 from public.soa_agreements a where a.id = agreement_id and a.tenant_id = (select public.auth_tenant_id())) and (select public.auth_role()) = 'admin');
create policy "soa admin read" on public.soa_agreement_dd for select
  using (exists (select 1 from public.soa_agreements a where a.id = agreement_id and a.tenant_id = (select public.auth_tenant_id())) and (select public.auth_role()) = 'admin');

-- a Final month is locked for good, also against the functions below
create or replace function public.soa_lock_guard() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare v_month uuid; v_status text;
begin
  v_month := coalesce(case when tg_op = 'DELETE' then old.month_id else new.month_id end, null);
  select status into v_status from public.soa_months where id = v_month;
  if v_status = 'Final' then raise exception 'This month is Final and cannot be changed. Put a correction in next month as a manual line.' using errcode = 'restrict_violation'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $fn$;
drop trigger if exists soa_lines_lock on public.soa_lines;
create trigger soa_lines_lock before insert or update or delete on public.soa_lines for each row execute function public.soa_lock_guard();
drop trigger if exists soa_dd_lock on public.soa_dd;
create trigger soa_dd_lock before insert or update or delete on public.soa_dd for each row execute function public.soa_lock_guard();

create or replace function public.soa_month_guard() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  if tg_op = 'DELETE' then
    if old.status = 'Final' then raise exception 'A Final month cannot be deleted.' using errcode = 'restrict_violation'; end if;
    return old;
  end if;
  if old.status = 'Final' then raise exception 'This month is Final and cannot be changed.' using errcode = 'restrict_violation'; end if;
  return new;
end $fn$;
drop trigger if exists soa_months_lock on public.soa_months;
create trigger soa_months_lock before update or delete on public.soa_months for each row execute function public.soa_month_guard();

------------------------------------------------------------ helpers
create or replace function public.soa_status(p_billed numeric, p_agreed numeric) returns text language sql immutable as $$
  select case when p_agreed is null then 'No agreed rate' when p_billed > p_agreed + 0.004 then 'Above agreed' else 'Matching' end
$$;
create or replace function public.soa_agreement_on(p_agent uuid, p_day date) returns uuid language sql stable security definer set search_path to 'public' as $$
  select id from public.soa_agreements where agent_id = p_agent and tenant_id = public.auth_tenant_id() and valid_from <= p_day and (valid_to is null or valid_to >= p_day)
   order by valid_from desc, created_at desc limit 1
$$;
create or replace function public.soa_rate_of(p_agreement uuid, p_charge text, p_feet text) returns numeric language sql stable security definer set search_path to 'public' as $$
  select r.rate from public.soa_agreement_rates r where r.agreement_id = p_agreement and lower(trim(r.charge_name)) = lower(trim(p_charge)) and r.container = p_feet limit 1
$$;
-- a booking's month: the ETD for an Export, the POD ETA for an Import, else the day it was made (India's calendar)
create or replace function public.soa_booking_day(p_type text, p_etd timestamptz, p_eta timestamptz, p_created timestamptz) returns date language sql immutable as $$
  select (coalesce(case when p_type = 'Import' then p_eta else p_etd end, p_created) at time zone 'Asia/Kolkata')::date
$$;

------------------------------------------------------------ the agreement (Admin)
create or replace function public.soa_save_agreement(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_id uuid; v_agent uuid := (p ->> 'agent_id')::uuid; r jsonb; v_me text;
begin
  perform public.soa_admin();
  if not exists (select 1 from public.agents where id = v_agent and tenant_id = v_ten) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p ->> 'ref'), '') = '' then raise exception 'The agreement needs a reference.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.soa_agreements (tenant_id, agent_id, ref, valid_from, valid_to, created_by)
  values (v_ten, v_agent, trim(p ->> 'ref'), (p ->> 'valid_from')::date, nullif(p ->> 'valid_to', '')::date, v_me) returning id into v_id;
  for r in select * from jsonb_array_elements(coalesce(p -> 'rates', '[]'::jsonb)) loop
    insert into public.soa_agreement_rates (agreement_id, charge_name, item_id, container, rate)
    values (v_id, trim(r ->> 'charge_name'), nullif(r ->> 'item_id', '')::uuid, r ->> 'container', (r ->> 'rate')::numeric);
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p -> 'dd', '[]'::jsonb)) loop
    insert into public.soa_agreement_dd (agreement_id, container, free_days, rate_per_day) values (v_id, r ->> 'container', (r ->> 'free_days')::int, (r ->> 'rate_per_day')::numeric);
  end loop;
  return v_id;
end $fn$;
revoke all on function public.soa_save_agreement(jsonb) from public, anon;
grant execute on function public.soa_save_agreement(jsonb) to authenticated;

------------------------------------------------------------ agent bills (Admin)
create or replace function public.soa_add_bill(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); a public.agents%rowtype; v_id uuid; v_me text;
begin
  perform public.soa_admin();
  select * into a from public.agents where id = (p ->> 'agent_id')::uuid and tenant_id = v_ten;
  if not found then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  if a.party_id is null then raise exception 'Link this agent to its party first (Agents > General > Edit). A bill is tied to the agent through that link, never by name.' using errcode = 'restrict_violation'; end if;
  if coalesce(upper(trim(p ->> 'currency')), 'USD') <> 'USD' then raise exception 'The Statement of Account is in USD only. Enter this bill as a manual USD line.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.soa_agent_bills (tenant_id, agent_id, party_id, ff_shipment_id, bill_no, bill_date, charge, container, qty, amount_usd, note, created_by)
  values (v_ten, a.id, a.party_id, nullif(p ->> 'ff_shipment_id', '')::uuid, trim(p ->> 'bill_no'), (p ->> 'bill_date')::date, coalesce(nullif(trim(p ->> 'charge'), ''), 'Agent bill'),
          nullif(p ->> 'container', ''), coalesce(nullif(p ->> 'qty', '')::numeric, 1), (p ->> 'amount_usd')::numeric, nullif(p ->> 'note', ''), v_me) returning id into v_id;
  return v_id;
end $fn$;
revoke all on function public.soa_add_bill(jsonb) from public, anon;
grant execute on function public.soa_add_bill(jsonb) to authenticated;

------------------------------------------------------------ open a month, refresh its lines
create or replace function public.soa_refresh(p_month uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare
  v_ten uuid := public.auth_tenant_id(); m public.soa_months%rowtype; v_end date; b record; l record; c record; bill record; inv record;
  v_agr uuid; v_feet text; v_agreed numeric; v_sec text; v_n integer := 0; v_skip integer := 0; v_cnt integer; v_free integer; v_rate numeric; v_days integer; v_amt numeric; v_dd record;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = v_ten;
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Final' then raise exception 'This month is Final and never changes.' using errcode = 'restrict_violation'; end if;
  v_end := (m.month + interval '1 month')::date;

  -- the agent's bookings in the month
  for b in
    select s.id, s.ref, s.booking_type, s.hbl_freight_terms, public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) as day
      from public.ff_shipments s
     where s.tenant_id = v_ten and s.agent_ref = m.agent_id and s.deleted_at is null and not s.is_test
       and public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) >= m.month
       and public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) < v_end
  loop
    v_sec := case when b.booking_type = 'Import' then 'B' else 'A' end;
    v_agr := public.soa_agreement_on(m.agent_id, b.day);
    -- uniform container size of the booking, for the agreed-rate lookup
    select case when count(distinct public.soa_feet(size_type)) = 1 then min(public.soa_feet(size_type)) end into v_feet from public.ff_containers where ff_shipment_id = b.id;
    -- Collections from the booking's Rates when the agent collects (Collect terms), USD only
    if coalesce(lower(b.hbl_freight_terms), '') = 'collect' then
      for l in select id, item_name, quantity, currency, amount from public.ff_rate_lines where ff_shipment_id = b.id loop
        if l.currency <> 'USD' then v_skip := v_skip + 1; continue; end if;
        v_agreed := case when v_feet is null or v_agr is null then null else public.soa_rate_of(v_agr, l.item_name, v_feet) * l.quantity end;
        insert into public.soa_lines (tenant_id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, source_ref)
        values (v_ten, m.id, m.agent_id, b.id, v_sec, 'collection', l.item_name, v_feet, l.quantity, round(l.amount, 2), round(v_agreed, 2), public.soa_status(round(l.amount, 2), round(v_agreed, 2)), 'booking', l.id)
        on conflict (month_id, source, source_ref) do update set billed_usd = excluded.billed_usd, agreed_usd = excluded.agreed_usd, status = excluded.status, qty = excluded.qty, charge = excluded.charge, container = excluded.container
        where public.soa_lines.source = 'booking';
        v_n := v_n + 1;
      end loop;
    end if;
    -- Collections from invoices raised to the agent's linked party on this booking, USD only
    for inv in
      select i.id, i.currency, coalesce(i.grand_total, i.total_inr, i.subtotal) as total, coalesce(i.zoho_invoice_number, i.erp_ref, i.invoice_no) as ref
        from public.invoices i join public.agents a on a.id = m.agent_id and a.party_id is not null and i.party_id = a.party_id
       where i.tenant_id = v_ten and i.ff_shipment_id = b.id and i.deleted_at is null and not i.is_test and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.locked_at is not null
    loop
      if inv.currency <> 'USD' then v_skip := v_skip + 1; continue; end if;
      insert into public.soa_lines (tenant_id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, source_ref, note)
      values (v_ten, m.id, m.agent_id, b.id, v_sec, 'collection', 'Invoice ' || inv.ref, null, 1, round(inv.total, 2), null, 'No agreed rate', 'invoice', inv.id, null)
      on conflict (month_id, source, source_ref) do update set billed_usd = excluded.billed_usd, charge = excluded.charge where public.soa_lines.source = 'invoice';
      v_n := v_n + 1;
    end loop;
  end loop;

  -- the agent's bills: tied to a booking in the month (A or B), or free of any booking by the bill date (E)
  for bill in
    select bl.*, s.booking_type, s.ref as bref, public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) as bday
      from public.soa_agent_bills bl left join public.ff_shipments s on s.id = bl.ff_shipment_id
     where bl.tenant_id = v_ten and bl.agent_id = m.agent_id
       and ((bl.ff_shipment_id is null and bl.bill_date >= m.month and bl.bill_date < v_end)
         or (bl.ff_shipment_id is not null and public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) >= m.month and public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) < v_end))
  loop
    v_sec := case when bill.ff_shipment_id is null then 'E' when bill.booking_type = 'Import' then 'B' else 'A' end;
    v_agr := public.soa_agreement_on(m.agent_id, coalesce(bill.bday, bill.bill_date));
    v_agreed := case when bill.container is null or v_agr is null then null else public.soa_rate_of(v_agr, bill.charge, bill.container) * bill.qty end;
    insert into public.soa_lines (tenant_id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, source_ref, note)
    values (v_ten, m.id, m.agent_id, bill.ff_shipment_id, v_sec, 'expense', bill.charge, bill.container, bill.qty, bill.amount_usd, round(v_agreed, 2), public.soa_status(bill.amount_usd, round(v_agreed, 2)), 'bill', bill.id, 'Bill ' || bill.bill_no)
    on conflict (month_id, source, source_ref) do update set billed_usd = excluded.billed_usd, agreed_usd = excluded.agreed_usd, status = excluded.status, qty = excluded.qty, charge = excluded.charge, container = excluded.container where public.soa_lines.source = 'bill';
    v_n := v_n + 1;
  end loop;

  -- detention / demurrage: one row per container of the agent's bookings in the month; free days and rate come from the agreement
  for c in
    select ct.id as cid, ct.container_no, ct.size_type, s.id as sid, s.ref, s.booking_type,
           public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) as day
      from public.ff_containers ct join public.ff_shipments s on s.id = ct.ff_shipment_id
     where s.tenant_id = v_ten and s.agent_ref = m.agent_id and s.deleted_at is null and not s.is_test
       and public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) >= m.month
       and public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) < v_end
  loop
    v_agr := public.soa_agreement_on(m.agent_id, c.day);
    v_feet := public.soa_feet(c.size_type);
    select d.free_days, d.rate_per_day into v_free, v_rate from public.soa_agreement_dd d where d.agreement_id = v_agr and d.container = v_feet;
    -- days used: discharge (Arrived at POD) to empty return, from the lifecycle ticks, when both are ticked
    select (r.done_on - a.done_on) into v_days
      from (select done_on from public.ff_lifecycle_ticks where ff_shipment_id = c.sid and step_name = 'Arrived at POD' and unticked_at is null order by ticked_at desc limit 1) a,
           (select done_on from public.ff_lifecycle_ticks where ff_shipment_id = c.sid and step_name = 'Empty returned' and unticked_at is null order by ticked_at desc limit 1) r;
    insert into public.soa_dd (tenant_id, month_id, ff_shipment_id, container_id, container_no, container, free_days, days_used, rate_per_day, amount)
    values (v_ten, m.id, c.sid, c.cid, c.container_no, v_feet, v_free, v_days, v_rate,
            case when v_rate is null or v_free is null or v_days is null then null else greatest(v_days - v_free, 0) * v_rate end)
    on conflict (month_id, container_id) do update set free_days = excluded.free_days, rate_per_day = excluded.rate_per_day, container = excluded.container,
      days_used = coalesce(public.soa_dd.days_used, excluded.days_used),
      amount = case when excluded.rate_per_day is null or excluded.free_days is null or coalesce(public.soa_dd.days_used, excluded.days_used) is null then null else greatest(coalesce(public.soa_dd.days_used, excluded.days_used) - excluded.free_days, 0) * excluded.rate_per_day end;
  end loop;
  -- section D lines follow the D&D rows that have an amount
  delete from public.soa_lines where month_id = m.id and source = 'dd' and source_ref not in (select id from public.soa_dd where month_id = m.id and amount is not null and amount > 0);
  insert into public.soa_lines (tenant_id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, source_ref, note)
  select v_ten, m.id, m.agent_id, d.ff_shipment_id, 'D', 'expense', 'Detention / demurrage ' || d.container_no, d.container, 1, d.amount, d.amount, 'Matching', 'dd', d.id, 'Days used ' || coalesce(d.days_used::text, '-') || ', free ' || coalesce(d.free_days::text, '-')
    from public.soa_dd d where d.month_id = m.id and d.amount is not null and d.amount > 0
  on conflict (month_id, source, source_ref) do update set billed_usd = excluded.billed_usd, agreed_usd = excluded.agreed_usd, note = excluded.note where public.soa_lines.source = 'dd';
  get diagnostics v_cnt = row_count;
  return jsonb_build_object('lines', v_n, 'skipped_not_usd', v_skip);
end $fn$;
revoke all on function public.soa_refresh(uuid) from public, anon;
grant execute on function public.soa_refresh(uuid) to authenticated;

create or replace function public.soa_open(p_agent uuid, p_month date) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_m date := date_trunc('month', p_month)::date; v_id uuid; v_prev public.soa_months%rowtype; v_me text;
begin
  perform public.soa_admin();
  if not exists (select 1 from public.agents where id = p_agent and tenant_id = v_ten) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  select id into v_id from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month = v_m;
  if v_id is null then
    select name into v_me from public.profiles where id = auth.uid();
    -- last month's Final SOA hands over its net payable; the very first month waits for the Admin to type it once
    select * into v_prev from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month = (v_m - interval '1 month')::date and status = 'Final';
    insert into public.soa_months (tenant_id, agent_id, month, opening_balance, created_by)
    values (v_ten, p_agent, v_m, case when v_prev.id is not null then v_prev.net_payable end, v_me) returning id into v_id;
    perform public.soa_refresh(v_id);
  end if;
  return v_id;
end $fn$;
revoke all on function public.soa_open(uuid, date) from public, anon;
grant execute on function public.soa_open(uuid, date) to authenticated;

------------------------------------------------------------ lines, opening balance, D&D days, finalise
create or replace function public.soa_add_line(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); m public.soa_months%rowtype; v_id uuid; v_agr uuid; v_agreed numeric; v_billed numeric := (p ->> 'billed_usd')::numeric; v_cont text := nullif(p ->> 'container', ''); v_qty numeric := coalesce(nullif(p ->> 'qty', '')::numeric, 1);
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = (p ->> 'month_id')::uuid and tenant_id = v_ten;
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Final' then raise exception 'This month is Final and cannot be changed.' using errcode = 'restrict_violation'; end if;
  if coalesce(upper(trim(p ->> 'currency')), 'USD') <> 'USD' then raise exception 'The Statement of Account is in USD only. Convert it and enter the USD amount.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p ->> 'note'), '') = '' then raise exception 'A manual line needs a note.' using errcode = 'restrict_violation'; end if;
  if (p ->> 'section') not in ('A', 'B', 'C', 'D', 'E') or (p ->> 'kind') not in ('collection', 'expense') then raise exception 'Choose a section and collection or expense.' using errcode = 'restrict_violation'; end if;
  v_agr := public.soa_agreement_on(m.agent_id, m.month);
  v_agreed := case when v_cont is null or v_agr is null then null else public.soa_rate_of(v_agr, p ->> 'charge', v_cont) * v_qty end;
  insert into public.soa_lines (tenant_id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, source_ref, note)
  values (v_ten, m.id, m.agent_id, nullif(p ->> 'ff_shipment_id', '')::uuid, p ->> 'section', p ->> 'kind', coalesce(nullif(trim(p ->> 'charge'), ''), 'Manual line'), v_cont, v_qty, v_billed, round(v_agreed, 2),
          public.soa_status(v_billed, round(v_agreed, 2)), 'manual', gen_random_uuid(), trim(p ->> 'note')) returning id into v_id;
  return v_id;
end $fn$;
revoke all on function public.soa_add_line(jsonb) from public, anon;
grant execute on function public.soa_add_line(jsonb) to authenticated;

create or replace function public.soa_move_line(p_line uuid, p_section text, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text; l public.soa_lines%rowtype;
begin
  perform public.soa_admin();
  if p_section not in ('A', 'B', 'C', 'D', 'E') then raise exception 'Choose a section from A to E.' using errcode = 'restrict_violation'; end if;
  select * into l from public.soa_lines where id = p_line and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That line does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.soa_lines set section = p_section, moved_from = coalesce(moved_from, l.section),
         note = trim(both ' ' from coalesce(note, '') || ' [moved ' || l.section || ' to ' || p_section || ' by ' || coalesce(v_me, 'Admin') || coalesce(': ' || nullif(trim(p_reason), ''), '') || ']')
   where id = p_line;
end $fn$;
revoke all on function public.soa_move_line(uuid, text, text) from public, anon;
grant execute on function public.soa_move_line(uuid, text, text) to authenticated;

create or replace function public.soa_delete_line(p_line uuid) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  perform public.soa_admin();
  delete from public.soa_lines where id = p_line and tenant_id = public.auth_tenant_id() and source = 'manual';
  if not found then raise exception 'Only a manual line can be deleted.' using errcode = 'restrict_violation'; end if;
end $fn$;
revoke all on function public.soa_delete_line(uuid) from public, anon;
grant execute on function public.soa_delete_line(uuid) to authenticated;

-- the first month's opening balance is typed once; later months take it from last month's Final SOA
create or replace function public.soa_set_opening(p_month uuid, p_amount numeric) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Final' then raise exception 'This month is Final and cannot be changed.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.soa_months x where x.agent_id = m.agent_id and x.tenant_id = m.tenant_id and x.status = 'Final' and x.month < m.month) then
    raise exception 'The opening balance comes from the previous Final month. It is typed only for the first month.' using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from public.soa_months x where x.agent_id = m.agent_id and x.tenant_id = m.tenant_id and x.opening_typed and x.id <> m.id) then
    raise exception 'The opening balance was already typed once for this agent.' using errcode = 'restrict_violation';
  end if;
  update public.soa_months set opening_balance = round(p_amount, 2), opening_typed = true where id = m.id;
end $fn$;
revoke all on function public.soa_set_opening(uuid, numeric) from public, anon;
grant execute on function public.soa_set_opening(uuid, numeric) to authenticated;

create or replace function public.soa_set_dd_days(p_id uuid, p_days integer) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare d public.soa_dd%rowtype; v_amt numeric;
begin
  perform public.soa_admin();
  select * into d from public.soa_dd where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That row does not exist.' using errcode = 'no_data_found'; end if;
  if p_days is not null and p_days < 0 then raise exception 'Days cannot be negative.' using errcode = 'restrict_violation'; end if;
  v_amt := case when d.rate_per_day is null or d.free_days is null or p_days is null then null else greatest(p_days - d.free_days, 0) * d.rate_per_day end;
  update public.soa_dd set days_used = p_days, amount = v_amt where id = p_id;
  perform public.soa_refresh(d.month_id);
end $fn$;
revoke all on function public.soa_set_dd_days(uuid, integer) from public, anon;
grant execute on function public.soa_set_dd_days(uuid, integer) to authenticated;

create or replace function public.soa_finalise(p_month uuid) returns numeric
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_coll numeric; v_exp numeric; v_net numeric; v_me text;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Final' then raise exception 'This month is already Final.' using errcode = 'restrict_violation'; end if;
  if m.opening_balance is null then raise exception 'Type the previous balance brought forward first (0.00 if there is none).' using errcode = 'restrict_violation'; end if;
  select coalesce(sum(billed_usd) filter (where kind = 'collection'), 0), coalesce(sum(billed_usd) filter (where kind = 'expense'), 0) into v_coll, v_exp from public.soa_lines where month_id = m.id;
  v_net := round(v_coll - v_exp + m.opening_balance, 2);
  select name into v_me from public.profiles where id = auth.uid();
  update public.soa_months set status = 'Final', net_payable = v_net, finalised_by = coalesce(v_me, 'Admin'), finalised_at = now() where id = m.id;
  return v_net;
end $fn$;
revoke all on function public.soa_finalise(uuid) from public, anon;
grant execute on function public.soa_finalise(uuid) to authenticated;
