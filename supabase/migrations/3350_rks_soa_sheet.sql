-- 3350 · RKS agent SOA as a settlement sheet (F16, F28, F53, F55, F56, F126; mockup 6)
--
-- What: the month's sheet is worked out in ONE place in the database (_rks_soa_build), for RKS only, and the approval, the balance carried
--       forward, the screen, the files and the rebate invoice all use that one figure.
-- Rules (owner, Dec 2026):
--   * a booking belongs to the month of its BOOKING DATE (Booking received on), and to the typed-in date only when that is blank (F53);
--   * Collect: the rebate we invoice to the agent. Prepaid: nothing is worked out; a credit counts only when the agent asks for it (F55);
--   * freight terms blank: the rebate is not counted, and the SOA cannot be approved until they are filled (F126);
--   * bookings on hold as cancelled or to be reused are left out, and the sheet says which;
--   * an approved SOA keeps the sheet as it was approved, so a later change of rates cannot change it silently;
--   * a booking already on an approved SOA of another month or agent is left out, so its rebate is never invoiced twice;
--   * a settled SOA is paid: nothing of it is carried on. An approved one not settled is carried once, into the next SOA approved after it, and
--     that one settles both. Earlier months still open have to be approved first, and an SOA already carried cannot be reopened under it;
--   * Mark as sent works on an approved SOA (F56: the lock refused it);
--   * the rebate invoice to the agent lives in a table of its own that only Admins can read. Staff (and the many invoice screens and reports,
--     which read the invoices table) never see it, so nobody can work the buy out from it (F16). A debit note or an invoice to an agent that
--     speaks of a rebate is refused in the normal invoice list for the same reason.
-- Kinetic and Fedrex keep what they have, except Mark as sent, which was broken for everyone.
-- Undo: 3350_undo.sql

-- ── 1. columns and the Admin-only table ─────────────────────────────────────────────────────────────────────────────────────
alter table public.soa_agent_extras add column if not exists asked_on date, add column if not exists paper_path text, add column if not exists paper_name text;
alter table public.soa_months add column if not exists sheet_snapshot jsonb;

create table if not exists public.soa_rebate_invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  agent_id uuid not null references public.agents(id) on delete restrict,
  month_id uuid not null references public.soa_months(id) on delete restrict,
  invoice_no text not null,
  invoice_date date not null,
  bill_to_name text not null,
  bill_to_address text,
  bill_to_country text not null,
  lut_number text not null,
  currency text not null default 'USD',
  amount numeric not null check (amount > 0),
  fx_rate numeric not null check (fx_rate > 0),
  amount_inr numeric not null,
  amount_in_words text,
  lines jsonb not null,
  status text not null default 'Raised' check (status in ('Raised', 'Cancelled')),
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  cancelled_by_name text,
  cancelled_at timestamptz,
  cancel_reason text,
  unique (tenant_id, invoice_no)
);
create unique index if not exists soa_rebate_invoices_one_live on public.soa_rebate_invoices (month_id) where status = 'Raised';
create index if not exists soa_rebate_invoices_agent on public.soa_rebate_invoices (agent_id);
alter table public.soa_rebate_invoices enable row level security;
revoke all on public.soa_rebate_invoices from public, anon, authenticated;
grant select on public.soa_rebate_invoices to authenticated;
drop policy if exists "rebate invoices admin read" on public.soa_rebate_invoices;
create policy "rebate invoices admin read" on public.soa_rebate_invoices for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_company_admin((select public.auth_tenant_id()))));

-- ── 2. which bookings belong to which month ─────────────────────────────────────────────────────────────────────────────────
create or replace function public._rks_soa_bookings(p_tenant uuid)
returns table(booking_id uuid, agent_id uuid, day date, terms text, left_out text)
language sql stable security definer set search_path to 'public' as $$
  with done as materialized (   -- bookings already on an approved SOA
    select (r ->> 'id')::uuid as bid, x.agent_id as aid, x.month as mo, a.name
      from public.soa_months x join public.agents a on a.id = x.agent_id cross join lateral jsonb_array_elements(x.sheet_snapshot -> 'rows') r
     where x.tenant_id = p_tenant and x.status in ('Finalised', 'Completed') and x.sheet_snapshot is not null)
  select s.id, s.agent_ref, dy.d,
         case when t.v ~* '^prepaid' then 'Prepaid' when t.v ~* '^collect' then 'Collect' end,
         case when s.workflow_status = 'Cancelled' or s.cancelled_at is not null then 'Cancelled'
              when s.on_hold and s.hold_reason ~* 'cancel|re-?use|resued' then 'On hold: ' || s.hold_reason
              else (select 'Already on the approved SOA of ' || k.name || ', ' || to_char(k.mo, 'FMMonth YYYY') from done k
                     where k.bid = s.id and (k.aid <> s.agent_ref or k.mo <> date_trunc('month', dy.d)::date) order by k.mo limit 1) end
    from public.ff_shipments s
    cross join lateral (select coalesce((select min(d.step_date) from public.ff_step_dates d where d.ff_shipment_id = s.id and d.step_code in ('imp_request', 'exp_request')),
                                        (s.created_at at time zone 'Asia/Kolkata')::date) as d) dy
    cross join lateral (select coalesce(nullif(trim(s.mbl_freight_terms), ''), nullif(trim(s.freight_terms), '')) as v) t
   where s.tenant_id = p_tenant and s.agent_ref is not null and s.deleted_at is null and not coalesce(s.is_test, false)
$$;
revoke all on function public._rks_soa_bookings(uuid) from public, anon, authenticated;

-- ── 3. the sheet: rows, credits, charges and totals of one agent and month, worked out now ──────────────────────────────────
create or replace function public._rks_soa_build(p_tenant uuid, p_agent uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_m date := date_trunc('month', p_month)::date; v_party uuid; v_name text; v_rows jsonb; v_out jsonb; v_cr jsonb; v_ch jsonb; v_oc jsonb; v_t jsonb;
begin
  select a.party_id, a.name into v_party, v_name from public.agents a where a.id = p_agent and a.tenant_id = p_tenant;
  with b as materialized (
    select x.* from public._rks_soa_bookings(p_tenant) x where x.agent_id = p_agent and x.day >= v_m and x.day < (v_m + interval '1 month')::date),
  k as materialized (select * from b where b.left_out is null),
  box as (   -- containers as people write them: 12X20 + 2X40; the booked count when no container row is there yet
    select k.booking_id, coalesce(c.n, public.ops_lead_int(s.number_of_containers::text), 0) as n,
           coalesce(c.mix, case when public.ops_lead_int(s.number_of_containers::text) > 0
                                then public.ops_lead_int(s.number_of_containers::text) || 'X' || coalesce(nullif(trim(coalesce(s.size_of_container, s.container_type)), ''), '?') end) as mix,
           coalesce(c.by_size, case when public.ops_lead_int(s.number_of_containers::text) > 0
                                then jsonb_build_object(coalesce(public.soa_feet(coalesce(s.size_of_container, s.container_type)), '?'), public.ops_lead_int(s.number_of_containers::text)) end, '{}'::jsonb) as by_size
      from k join public.ff_shipments s on s.id = k.booking_id
      left join lateral (
        select sum(q.n)::int as n, string_agg(q.n || 'X' || q.ft, ' + ' order by q.ft) as mix, jsonb_object_agg(q.ft, q.n) as by_size
          from (select coalesce(public.soa_feet(ct.size_type), nullif(trim(ct.size_type), ''), '?') as ft, count(*)::int as n
                  from public.ff_containers ct where ct.ff_shipment_id = k.booking_id group by 1) q) c on true),
  rt as (    -- the typed rates, times the containers of each type (the saved count when no such container row exists)
    select r.ff_shipment_id as bid,
           sum(q.n * r.sell_rate) filter (where r.currency = 'USD') as sell, sum(q.n * r.buy_rate) filter (where r.currency = 'USD') as buy,
           sum(q.n * coalesce(r.line_paid_rate, case when r.rebate_rate > 0 then r.buy_rate + r.rebate_rate end)) filter (where r.currency = 'USD') as paid,
           sum(q.n * greatest(coalesce(r.rebate_rate, 0), 0)) filter (where r.currency = 'USD' and coalesce(r.rebate_direction, 'from') <> 'to') as reb_in,
           sum(q.n * greatest(coalesce(r.rebate_rate, 0), 0)) filter (where r.currency = 'USD' and r.rebate_direction = 'to') as reb_out,
           sum(q.n * greatest(coalesce(r.rebate_rate, 0), 0)) filter (where r.currency = 'USD' and coalesce(r.rebate_direction, 'from') <> 'to'
                                                                        and (r.rebate_party_id is null or r.rebate_party_id = v_party)) as reb_agent,
           sum(q.n * greatest(coalesce(r.incentive_rate, 0), 0)) filter (where r.currency = 'USD') as inc,
           min(r.rebate_party_id::text) filter (where r.rebate_rate > 0)::uuid as party,
           count(*) filter (where r.currency <> 'USD' and (r.sell_rate > 0 or r.buy_rate > 0 or r.rebate_rate > 0))::int as other_cur
      from public.ff_agent_rates r join k on k.booking_id = r.ff_shipment_id
      cross join lateral (select coalesce(nullif((select count(*) from public.ff_containers c where c.ff_shipment_id = r.ff_shipment_id and c.size_type = r.container_type), 0),
                                          r.saved_qty, 0)::numeric as n) q
     group by r.ff_shipment_id),
  zf as (    -- what the line charged for freight: its bills in Zoho
    select l.booking_id as bid, round(sum(l.usd), 2) as usd, string_agg(distinct l.bill_no, ', ') as nos
      from public._line_freight_rows(p_tenant) l join k on k.booking_id = l.booking_id where l.kind = 'freight' group by l.booking_id),
  uf as (    -- else the line's freight invoice uploaded on the booking and read by the ERP
    select d.ff_shipment_id as bid, string_agg(distinct nullif(d.vendor_invoice_no, ''), ', ') as nos,
           round(sum(case when ch ->> 'cur' = 'USD' then (ch ->> 'rate')::numeric * coalesce((ch ->> 'qty')::numeric, 1)
                          when fx.rate > 0 then (ch ->> 'inr')::numeric / fx.rate end), 2) as usd
      from (select distinct on (x.ff_shipment_id, coalesce(nullif(trim(x.vendor_invoice_no), ''), x.id::text)) x.*   -- the same invoice uploaded twice counts once
              from public.sales_purchase_docs x where x.tenant_id = p_tenant and x.removed_at is null and x.inv_read is not null
             order by x.ff_shipment_id, coalesce(nullif(trim(x.vendor_invoice_no), ''), x.id::text), x.created_at desc) d
      join k on k.booking_id = d.ff_shipment_id
      cross join lateral jsonb_array_elements(case jsonb_typeof(d.inv_read -> 'charges') when 'array' then d.inv_read -> 'charges' else '[]' end) ch
      left join lateral (select u.rate from public.usd_rate_on(k.day) u) fx on true
     where ch ->> 'name' ~* 'sea ?freight|ocean freight|basic freight'
     group by d.ff_shipment_id),
  h as (
    select k.booking_id, k.day, k.terms, s.ref, s.hbl_no, s.mbl_no, coalesce(nullif(trim(s.port_of_loading), ''), nullif(trim(s.origin), '')) as pol, nullif(trim(s.destination), '') as pod,
           nullif(trim(s.shipper), '') as shipper, nullif(trim(s.consignee), '') as consignee, coalesce(s.pol_etd, s.etd)::date as etd, coalesce(s.pod_eta, s.eta)::date as eta,
           coalesce(s.dsr_actual_arrival, (select min(c.discharged_on) from public.ff_containers c where c.ff_shipment_id = s.id)) as arrived,
           box.n, box.mix, box.by_size, rt.bid is not null as has_rates, coalesce(rt.other_cur, 0) as other_cur,
           coalesce(rt.sell, 0) as sell, coalesce(rt.buy, 0) as buy,
           case when k.terms = 'Prepaid' then null else rt.paid end as paid,
           case when k.terms = 'Prepaid' then 0 else coalesce(rt.reb_in, 0) end as reb_in, case when k.terms = 'Prepaid' then 0 else coalesce(rt.reb_out, 0) end as reb_out,
           case when k.terms = 'Prepaid' then 0 else coalesce(rt.reb_agent, 0) end as reb_agent, coalesce(rt.inc, 0) as inc,
           coalesce((select coalesce(nullif(p.display_name, ''), p.legal_name) from public.parties p where p.id = rt.party), v_name) as reb_with,
           coalesce(nullif(zf.usd, 0), nullif(uf.usd, 0)) as line_paid, case when coalesce(zf.usd, 0) <> 0 then zf.nos else uf.nos end as line_nos
      from k join public.ff_shipments s on s.id = k.booking_id
      left join box on box.booking_id = k.booking_id left join rt on rt.bid = k.booking_id
      left join zf on zf.bid = k.booking_id left join uf on uf.bid = k.booking_id),
  r as (
    select h.*, case when h.terms = 'Collect' then round(h.reb_agent, 2) else 0 end as to_invoice,
           -- margin actual: sell less what the line really charged (after the rebate) less the incentive; before the line's invoice is in, the typed buy stands in
           case when h.sell = 0 then null
                when h.line_paid > 0 then round(h.sell - (h.line_paid - h.reb_in + h.reb_out) - h.inc, 2)
                when h.buy = 0 then null else round(h.sell - h.buy - h.inc, 2) end as margin
      from h)
  select coalesce((select jsonb_agg(jsonb_build_object('id', r.booking_id, 'ref', r.ref, 'date', r.day, 'hbl', r.hbl_no, 'mbl', r.mbl_no, 'pol', r.pol, 'pod', r.pod,
             'containers', r.n, 'mix', r.mix, 'by_size', r.by_size, 'shipper', r.shipper, 'consignee', r.consignee, 'etd', r.etd, 'eta', r.eta, 'arrived', r.arrived, 'terms', r.terms,
             'has_rates', r.has_rates, 'other_cur', r.other_cur, 'sell', round(r.sell, 2), 'buy', round(r.buy, 2), 'payable', round(r.paid, 2),
             'rebate', round(case when r.reb_out > 0 then r.reb_out else r.reb_in end, 2), 'rebate_dir', case when r.reb_out > 0 then 'to' else 'from' end,
             'rebate_with', case when r.reb_in + r.reb_out > 0 then r.reb_with end, 'to_invoice', r.to_invoice, 'incentive', round(r.inc, 2),
             'line_paid', r.line_paid, 'line_nos', r.line_nos, 'margin', r.margin, 'margin_actual', coalesce(r.line_paid > 0, false)) order by r.day, r.ref) from r), '[]'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object('ref', s.ref, 'why', b.left_out) order by s.ref) from b join public.ff_shipments s on s.id = b.booking_id where b.left_out is not null), '[]'::jsonb),
         jsonb_build_object('bookings', (select count(*) from r), 'containers', coalesce((select sum(r.n) from r), 0),
             'sell', coalesce((select sum(r.sell) from r), 0), 'buy', coalesce((select sum(r.buy) from r), 0), 'payable', coalesce((select sum(r.paid) from r), 0),
             'incentive', coalesce((select sum(r.inc) from r), 0), 'line_paid', coalesce((select sum(r.line_paid) from r), 0), 'margin', coalesce((select sum(r.margin) from r), 0),
             'rebate', coalesce((select sum(r.to_invoice) from r), 0), 'no_terms', (select count(*) from r where r.terms is null), 'no_rates', (select count(*) from r where not r.has_rates),
             'waiting_rebate', coalesce((select sum(r.reb_agent) from r where r.terms is null), 0), 'other_cur', (select count(*) from r where r.other_cur > 0))
    into v_rows, v_out, v_t;

  select coalesce(jsonb_agg(x.j order by x.o) filter (where x.kind = 'Paid to agent' and x.currency = 'USD'), '[]'::jsonb),
         coalesce(jsonb_agg(x.j order by x.o) filter (where x.kind = 'Extra charge' and x.currency = 'USD'), '[]'::jsonb),
         coalesce(jsonb_agg(x.j order by x.o) filter (where x.currency <> 'USD'), '[]'::jsonb)
    into v_cr, v_ch, v_oc
    from (select e.kind, e.currency, e.created_at as o,
                 jsonb_build_object('id', e.id, 'ref', s.ref, 'what', e.narration, 'amount', round(e.amount, 2), 'currency', e.currency, 'asked_on', e.asked_on, 'paper_path', e.paper_path, 'paper_name', e.paper_name) as j
            from public.soa_agent_extras e left join public.ff_shipments s on s.id = e.ff_shipment_id
           where e.tenant_id = p_tenant and e.agent_id = p_agent and e.month = v_m) x;
  v_t := v_t || jsonb_build_object('credits', coalesce((select sum((c ->> 'amount')::numeric) from jsonb_array_elements(v_cr) c), 0),
                                   'charges', coalesce((select sum((c ->> 'amount')::numeric) from jsonb_array_elements(v_ch) c), 0));
  v_t := v_t || jsonb_build_object('to_invoice', round((v_t ->> 'rebate')::numeric + (v_t ->> 'charges')::numeric, 2),
                                   'net', round((v_t ->> 'rebate')::numeric + (v_t ->> 'charges')::numeric - (v_t ->> 'credits')::numeric, 2));
  return jsonb_build_object('rows', v_rows, 'left_out', v_out, 'credits', v_cr, 'charges', v_ch, 'not_usd', v_oc, 'totals', v_t);
end $$;
revoke all on function public._rks_soa_build(uuid, uuid, date) from public, anon, authenticated;

-- ── 4. what the screen reads ────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public._rks_soa_admin()
returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_t is null or not public.is_company_admin(v_t) then
    raise exception 'The agent SOA is for Admins only.' using errcode = 'insufficient_privilege';
  end if;
  if not public.is_rks_tenant(v_t) then raise exception 'This SOA sheet is for RKS.' using errcode = 'restrict_violation'; end if;
  return v_t;
end $$;
revoke all on function public._rks_soa_admin() from public, anon, authenticated;

/* What still stops the rebate invoice, in plain words. Nothing here is filled in by itself. */
create or replace function public._rks_soa_missing(p_tenant uuid, p_agent uuid, p_date date)
returns text[] language plpgsql stable security definer set search_path to 'public' as $$
declare m text[] := '{}'; v_c text; v_n text;
begin
  select a.name, coalesce(nullif(trim(a.country), ''), nullif(trim(p.country), '')) into v_n, v_c from public.agents a left join public.parties p on p.id = a.party_id where a.id = p_agent;
  if v_c is null then m := m || ('The country of ' || coalesce(v_n, 'the agent') || ' is blank. Fill it on the agent''s page.');
  elsif v_c ~* '^(india|in|ind)$' then m := m || (coalesce(v_n, 'The agent') || ' is in India. An invoice inside India needs GST; make it from Invoicing after asking your CA.'); end if;
  if not exists (select 1 from public.company_settings c where c.tenant_id = p_tenant and nullif(trim(c.lut_number), '') is not null) then
    m := m || 'The LUT number is blank. Fill it in Company settings.'::text; end if;
  if not exists (select 1 from public.fx_rates f where f.tenant_id = p_tenant and f.currency = 'USD' and f.rate_date = p_date and f.rate_inr > 0) then
    m := m || ('There is no USD rate for ' || to_char(p_date, 'DD/MM/YYYY') || '. Enter it from the $ button at the top.'); end if;
  return m;
end $$;
revoke all on function public._rks_soa_missing(uuid, uuid, date) from public, anon, authenticated;

create or replace function public.rks_soa_sheet(p_agent uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public._rks_soa_admin(); v_m date := date_trunc('month', p_month)::date; a record; m public.soa_months%rowtype; v_live jsonb; v_carry jsonb := '[]'; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select x.id, x.name, coalesce(nullif(trim(x.country), ''), nullif(trim(p.country), '')) as country,
         coalesce(nullif(trim(concat_ws(', ', nullif(trim(x.address), ''), nullif(trim(x.city), ''))), ''), nullif(trim(p.address_raw), ''), nullif(trim(concat_ws(', ', nullif(trim(p.address_line), ''), nullif(trim(p.city), ''))), '')) as address
    into a from public.agents x left join public.parties p on p.id = x.party_id where x.id = p_agent and x.tenant_id = v_t;
  if a.id is null then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  select * into m from public.soa_months where tenant_id = v_t and agent_id = p_agent and month = v_m;
  v_live := public._rks_soa_build(v_t, p_agent, v_m);
  if m.id is not null then select coalesce(jsonb_agg(jsonb_build_object('month', c.month, 'amount', c.amount, 'status', c.status) order by c.month), '[]') into v_carry from public.soa_carry_list(m.id) c; end if;
  return jsonb_build_object(
    'agent', jsonb_build_object('id', a.id, 'name', a.name, 'country', a.country, 'address', a.address),
    'month', case when m.id is not null then jsonb_build_object('id', m.id, 'status', m.status, 'opening', m.opening_balance, 'net', m.net_payable, 'approved_by', m.finalised_by, 'approved_at', m.finalised_at,
               'sent_at', m.sent_at, 'sent_by', m.sent_by, 'sent_note', m.sent_note,
               'carried_into', (select n.month from public.soa_months n where n.id = m.carried_to_soa_id and n.status in ('Finalised', 'Completed') and not m.carry_excluded), 'receipt_name', m.receipt_name, 'receipt_path', m.receipt_path, 'completed_at', m.completed_at) end,
    'sheet', case when m.status in ('Finalised', 'Completed') and m.sheet_snapshot is not null then m.sheet_snapshot else v_live end,
    'live_net', v_live -> 'totals' -> 'net', 'live_bookings', v_live -> 'totals' -> 'bookings', 'carry', v_carry,
    'missing', to_jsonb(public._rks_soa_missing(v_t, p_agent, v_today)),
    'invoice', (select to_jsonb(i) - 'tenant_id' - 'created_by' from public.soa_rebate_invoices i where i.month_id = m.id and i.status = 'Raised'),
    'cancelled', coalesce((select jsonb_agg(jsonb_build_object('no', i.invoice_no, 'amount', i.amount, 'reason', i.cancel_reason, 'by', i.cancelled_by_name, 'at', i.cancelled_at) order by i.created_at) from public.soa_rebate_invoices i where i.month_id = m.id and i.status = 'Cancelled'), '[]'));
end $$;
revoke all on function public.rks_soa_sheet(uuid, date) from public, anon;
grant execute on function public.rks_soa_sheet(uuid, date) to authenticated;

create or replace function public.rks_soa_counts()
returns table(agent_id uuid, month date, bookings integer, collect integer, prepaid integer, not_set integer)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare v_t uuid := public._rks_soa_admin();
begin
  return query select b.agent_id, date_trunc('month', b.day)::date, count(*)::int, count(*) filter (where b.terms = 'Collect')::int, count(*) filter (where b.terms = 'Prepaid')::int, count(*) filter (where b.terms is null)::int
    from public._rks_soa_bookings(v_t) b where b.left_out is null group by 1, 2;
end $$;
revoke all on function public.rks_soa_counts() from public, anon;
grant execute on function public.rks_soa_counts() to authenticated;

-- ── 5. the rebate invoice to the agent: no original invoice needed, Admins only ─────────────────────────────────────────────
create or replace function public.rks_soa_raise_rebate_invoice(p_month uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._rks_soa_admin(); m public.soa_months%rowtype; v_d date := (now() at time zone 'Asia/Kolkata')::date; v_miss text[]; v_amt numeric; v_rate numeric; v_n int; v_no text; v_id uuid; v_lines jsonb; a record;
begin
  select * into m from public.soa_months where id = p_month and tenant_id = v_t for update;
  if not found then raise exception 'That SOA does not exist.' using errcode = 'no_data_found'; end if;
  if m.status not in ('Finalised', 'Completed') or m.sheet_snapshot is null then raise exception 'Approve the SOA first. The debit note is made from the approved figures.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.soa_rebate_invoices i where i.month_id = m.id and i.status = 'Raised') then raise exception 'The debit note for this month is already raised.' using errcode = 'restrict_violation'; end if;
  v_amt := coalesce((m.sheet_snapshot -> 'totals' ->> 'to_invoice')::numeric, 0);
  if v_amt <= 0 then raise exception 'There is no rebate to invoice in this month.' using errcode = 'restrict_violation'; end if;
  v_miss := public._rks_soa_missing(v_t, m.agent_id, v_d);
  if cardinality(v_miss) > 0 then raise exception 'The debit note cannot be made yet. %', array_to_string(v_miss, ' ') using errcode = 'restrict_violation'; end if;
  select f.rate_inr into v_rate from public.fx_rates f where f.tenant_id = v_t and f.currency = 'USD' and f.rate_date = v_d and f.rate_inr > 0 limit 1;
  select coalesce(nullif(trim(x.legal_name), ''), nullif(trim(p.legal_name), ''), x.name) as name, coalesce(nullif(trim(x.country), ''), nullif(trim(p.country), '')) as country,
         coalesce(nullif(trim(concat_ws(', ', nullif(trim(x.address), ''), nullif(trim(x.city), ''))), ''), nullif(trim(p.address_raw), ''), nullif(trim(concat_ws(', ', nullif(trim(p.address_line), ''), nullif(trim(p.city), ''))), '')) as address
    into a from public.agents x left join public.parties p on p.id = x.party_id where x.id = m.agent_id;
  select jsonb_agg(l.j order by l.o, l.k) into v_lines from (
    select 1 as o, r ->> 'ref' as k, jsonb_build_object('what', 'Rebate', 'ref', r ->> 'ref', 'bl', coalesce(r ->> 'hbl', r ->> 'mbl'), 'mix', r ->> 'mix', 'amount', (r ->> 'to_invoice')::numeric) as j
      from jsonb_array_elements(m.sheet_snapshot -> 'rows') r where (r ->> 'to_invoice')::numeric > 0
    union all
    select 2, c ->> 'what', jsonb_build_object('what', c ->> 'what', 'ref', c ->> 'ref', 'amount', (c ->> 'amount')::numeric) from jsonb_array_elements(m.sheet_snapshot -> 'charges') c) l;
  v_n := public.next_document_number('rks_rebate', public.fy_code());
  v_no := 'RB' || public.fy_code() || '-' || lpad(v_n::text, 4, '0');   -- its own series, so no gap shows in the debit notes staff can see
  insert into public.soa_rebate_invoices (tenant_id, agent_id, month_id, invoice_no, invoice_date, bill_to_name, bill_to_address, bill_to_country, lut_number, amount, fx_rate, amount_inr, amount_in_words, lines, created_by_name)
  values (v_t, m.agent_id, m.id, v_no, v_d, a.name, a.address, a.country, (select trim(c.lut_number) from public.company_settings c where c.tenant_id = v_t), v_amt, v_rate, round(v_amt * v_rate, 2),
          public.amount_in_words(v_amt, 'USD'), v_lines, (select p.name from public.profiles p where p.id = auth.uid())) returning id into v_id;
  return jsonb_build_object('id', v_id, 'invoice_no', v_no, 'amount', v_amt);
end $$;
revoke all on function public.rks_soa_raise_rebate_invoice(uuid) from public, anon;
grant execute on function public.rks_soa_raise_rebate_invoice(uuid) to authenticated;

create or replace function public.rks_soa_cancel_rebate_invoice(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._rks_soa_admin();
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for cancelling this debit note.' using errcode = 'restrict_violation'; end if;
  update public.soa_rebate_invoices set status = 'Cancelled', cancel_reason = trim(p_reason), cancelled_at = now(), cancelled_by_name = (select p.name from public.profiles p where p.id = auth.uid())
   where id = p_id and tenant_id = v_t and status = 'Raised';
  if not found then raise exception 'That debit note does not exist or is already cancelled.' using errcode = 'no_data_found'; end if;
end $$;
revoke all on function public.rks_soa_cancel_rebate_invoice(uuid, text) from public, anon;
grant execute on function public.rks_soa_cancel_rebate_invoice(uuid, text) to authenticated;

-- ── 6. F16: a rebate never goes into the normal invoice list on RKS, where staff would read it ──────────────────────────────
create or replace function public.guard_rks_rebate_line()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare i record;
begin
  if concat_ws(' ', new.particulars, new.narration) !~* 'rebate' then return new; end if;
  select x.tenant_id, x.type, x.doc_kind, x.party_id into i from public.invoices x where x.id = new.invoice_id;
  if i.type is distinct from 'AR' or not public.is_rks_tenant(i.tenant_id) then return new; end if;
  if i.doc_kind = 'Debit Note' or exists (select 1 from public.agents a where a.tenant_id = i.tenant_id and a.party_id = i.party_id) then
    raise exception 'A rebate to an agent is billed from the agent''s SOA, where only Admins see it. Staff can read the invoices listed here.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
revoke all on function public.guard_rks_rebate_line() from public, anon, authenticated;
drop trigger if exists ab_guard_rks_rebate_line on public.invoice_lines;
create trigger ab_guard_rks_rebate_line before insert or update of particulars, narration on public.invoice_lines for each row execute function public.guard_rks_rebate_line();

-- who added, changed or removed a credit is kept in the history (Admins only)
drop trigger if exists soa_agent_extras_audit on public.soa_agent_extras;
create trigger soa_agent_extras_audit after insert or update or delete on public.soa_agent_extras for each row execute function public.audit_row_change();

-- ── 7. one figure for the approval, the carry forward and the sheet ─────────────────────────────────────────────────────────
create or replace function public._soa_own_net(p_month uuid)
returns numeric language plpgsql stable security definer set search_path to 'public' as $$
declare m public.soa_months%rowtype; v_c numeric; v_e numeric; v_g numeric;
begin
  select * into m from public.soa_months where id = p_month;
  if not found then return 0; end if;
  if public.is_rks_tenant(m.tenant_id) then   -- 3350: the sheet's net, and the approved one once approved
    if m.status in ('Finalised', 'Completed') then return round(coalesce(m.net_payable, 0) - coalesce((select sum((e ->> 'amount')::numeric) from jsonb_array_elements(m.bf_snapshot) e), 0), 2); end if;
    return round((public._rks_soa_build(m.tenant_id, m.agent_id, m.month) -> 'totals' ->> 'net')::numeric + coalesce(m.opening_balance, 0), 2);
  end if;
  select coalesce(sum(billed_usd) filter (where kind = 'collection'), 0), coalesce(sum(billed_usd) filter (where kind = 'expense'), 0) into v_c, v_e from public.soa_lines where month_id = m.id;
  select coalesce(sum(owed_amount), 0) into v_g from public.soa_giveback where soa_id = m.id and dispute_status = 'Agreed';
  return round(v_c - v_e + coalesce(m.opening_balance, 0) - v_g, 2);
end $$;

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.soa_finalise(uuid,boolean)', 'v_disp integer; v_next uuid;', 'v_disp integer; v_next uuid; v_sheet jsonb;'],
    -- the RKS approval: the sheet's own figures, refused while freight terms are blank
    array['public.soa_finalise(uuid,boolean)', $a$  select coalesce(sum(owed_amount), 0) into v_gb from public.soa_giveback where soa_id = m.id and dispute_status = 'Agreed';$a$,
          $b$  if public.is_rks_tenant(m.tenant_id) then   -- 3350
    v_sheet := public._rks_soa_build(m.tenant_id, m.agent_id, m.month);
    if (v_sheet -> 'totals' ->> 'no_terms')::int > 0 then
      raise exception 'Freight terms (Collect or Prepaid) are not set on %. Set them first; the rebate depends on them.',
        (select string_agg(r ->> 'ref', ', ') from jsonb_array_elements(v_sheet -> 'rows') r where r ->> 'terms' is null) using errcode = 'restrict_violation';
    end if;
    if exists (select 1 from public.soa_months e where e.tenant_id = m.tenant_id and e.agent_id = m.agent_id and e.month < m.month and e.status in ('Draft', 'Reopened') and not e.carry_excluded) then
      raise exception 'Approve the SOA of % first. What it leaves open is added to this one.', (select string_agg(to_char(e.month, 'FMMonth YYYY'), ', ' order by e.month) from public.soa_months e
        where e.tenant_id = m.tenant_id and e.agent_id = m.agent_id and e.month < m.month and e.status in ('Draft', 'Reopened') and not e.carry_excluded) using errcode = 'restrict_violation';
    end if;
    v_coll := (v_sheet -> 'totals' ->> 'to_invoice')::numeric; v_exp := (v_sheet -> 'totals' ->> 'credits')::numeric;
    if exists (select 1 from public.soa_rebate_invoices i where i.month_id = m.id and i.status = 'Raised' and i.amount <> v_coll) then
      raise exception 'The debit note already raised for this month is for another amount. Cancel it first, then approve and raise it again.' using errcode = 'restrict_violation';
    end if;
  end if;
  select coalesce(sum(owed_amount), 0) into v_gb from public.soa_giveback where soa_id = m.id and dispute_status = 'Agreed';$b$],
    array['public.soa_finalise(uuid,boolean)', 'bf_snapshot = v_snap, disputed_carried', 'bf_snapshot = v_snap, sheet_snapshot = v_sheet, disputed_carried'],
    -- the months carried in are settled by this SOA
    array['public.soa_finalise(uuid,boolean)', $a$disputed_carried = v_disp > 0 where id = m.id;$a$, $b$disputed_carried = v_disp > 0 where id = m.id;
  if v_sheet is not null then update public.soa_months set carried_to_soa_id = m.id where id in (select (e ->> 'soa_id')::uuid from jsonb_array_elements(v_snap) e); end if;$b$],
    -- a settled month is paid, so the next one starts at 0 on RKS; the previous balance is asked for only on an agent's first SOA
    array['public.soa_open(uuid,date)', $a$    insert into public.soa_months (tenant_id, agent_id, month, opening_balance, created_by)$a$, $b$    if public.is_rks_tenant(v_ten) then v_open := case when exists (select 1 from public.soa_months x where x.tenant_id = v_ten and x.agent_id = p_agent) then 0 end; end if;   -- 3350
    insert into public.soa_months (tenant_id, agent_id, month, opening_balance, created_by)$b$],
    array['public.soa_open(uuid,date)', $a$month < v_m and status <> 'Completed' and not carry_excluded;$a$, $b$month < v_m and status <> 'Completed' and not carry_excluded and not public.is_rks_tenant(v_ten);$b$],
    array['public.soa_chain(uuid,date)', $a$  select name into v_me from$a$, $b$  if public.is_rks_tenant(v_ten) then return 0; end if;   -- 3350: a settled month carries nothing on
  select name into v_me from$b$],
    -- nothing owed either way: no payment proof to ask for
    array['public.soa_complete(uuid)', $a$  if m.receipt_path is null then$a$, $b$  if m.receipt_path is null and not (public.is_rks_tenant(m.tenant_id) and coalesce(m.net_payable, 0) = 0) then$b$],
    array['public.soa_reopen(uuid,text)', $a$  if m.carry_closed then raise$a$, $b$  if public.is_rks_tenant(m.tenant_id) and not m.carry_excluded and exists (select 1 from public.soa_months n where n.id = m.carried_to_soa_id and n.status in ('Finalised', 'Completed')) then   -- 3350
    raise exception 'The balance of this SOA is in the approved SOA of %. Reopen that one first.', (select to_char(n.month, 'FMMonth YYYY') from public.soa_months n where n.id = m.carried_to_soa_id) using errcode = 'restrict_violation';
  end if;
  if m.carry_closed then raise$b$],
    -- both ways of reopening come through here: the sent mark goes (so the "not sent" reminder works again), and the months it carried go back to the approved SOA that had them before
    array['public._soa_undo_forward(uuid)', $a$   where carried_to_soa_id = p_month and carry_closed;$a$, $b$   where carried_to_soa_id = p_month and carry_closed;
  if public.is_rks_tenant((select tenant_id from public.soa_months where id = p_month)) then   -- 3350
    update public.soa_months set sent_at = null, sent_by = null where id = p_month;
    update public.soa_months x set carried_to_soa_id = (select n.id from public.soa_months n where n.tenant_id = x.tenant_id and n.agent_id = x.agent_id and n.id <> p_month and n.status in ('Finalised', 'Completed')
                                                          and n.bf_snapshot @> jsonb_build_array(jsonb_build_object('soa_id', x.id)) order by n.month desc limit 1)
     where x.carried_to_soa_id = p_month;
  end if;$b$],
    -- an open balance that a later approved SOA already holds is counted once (agent list, Finance agent table)
    array['public.rks_agent_list_stats()', $a$where m.agent_id = a.id and m.status <> 'Completed')$a$, $b$where m.agent_id = a.id and m.status <> 'Completed'
                 and (not public.is_rks_tenant(m.tenant_id) or (m.status = 'Finalised' and not exists (select 1 from public.soa_months n where n.id = m.carried_to_soa_id and n.status in ('Finalised', 'Completed')))))$b$],
    array['public._fin_core_fin_agent_scorecard(text,date,date)', $a$ and m.net_payable is not null
     group by m.agent_id)$a$, $b$ and m.net_payable is not null
       and (m.status = 'Completed' or not public.is_rks_tenant(m.tenant_id) or (m.status = 'Finalised' and not exists (select 1 from public.soa_months n where n.id = m.carried_to_soa_id and n.status in ('Finalised', 'Completed'))))
     group by m.agent_id)$b$],
    -- F56: the month's lock refused the sent date
    array['public.soa_mark_sent(uuid,text)', $a$  update public.soa_months set sent_at = now()$a$, $b$  perform set_config('app.soa_fn', '1', true);   -- 3350
  update public.soa_months set sent_at = now()$b$],
    array['public.soa_mark_sent(uuid,text)', $a$sent_note = nullif(trim(coalesce(p_note, '')), '') where id = p_month;$a$, $b$sent_note = nullif(trim(coalesce(p_note, '')), '') where id = p_month;
  perform set_config('app.soa_fn', '', true);$b$],
    -- F16: on RKS the SOA stays with real Admins, whatever is ticked
    array['public.soa_admin(text)', $a$  if public.ff_rules_tenant(public.auth_tenant_id()) then$a$, $b$  if public.is_rks_tenant(public.auth_tenant_id()) and not public.is_company_admin(public.auth_tenant_id()) then   -- 3350
    raise exception 'The Statement of Account is for Admins only.' using errcode = 'insufficient_privilege';
  end if;
  if public.ff_rules_tenant(public.auth_tenant_id()) then$b$],
    -- F53: the booking date decides the month everywhere the SOA is counted on RKS
    array['public.agent_soa_month(uuid,date)', $a$    select x.booking_id, x.ref, x.lane, x.made, x.prepaid, x.containers
      from public._fin_bookings(array[v_t]) x
      join public.ff_shipments s on s.id = x.booking_id$a$, $b$    select x.booking_id, x.ref, x.lane, x.made, x.prepaid, x.containers
      from (select y.booking_id, y.ref, y.lane, y.prepaid, y.containers,   -- 3350
                   case when public.is_rks_tenant(v_t) then coalesce((select min(d.step_date) from public.ff_step_dates d where d.ff_shipment_id = y.booking_id and d.step_code in ('imp_request', 'exp_request')), y.made) else y.made end as made
              from public._fin_bookings(array[v_t]) y) x
      join public.ff_shipments s on s.id = x.booking_id$b$],
    array['public._soa_settle_rows(uuid)', $a$date_trunc('month', public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at)) = mo.mo)$a$,
          $b$date_trunc('month', case when public.is_rks_tenant(p_ten) then case when not (coalesce(s.on_hold, false) and coalesce(s.hold_reason, '') ~* 'cancel|re-?use|resued') then coalesce((select min(d.step_date) from public.ff_step_dates d where d.ff_shipment_id = s.id and d.step_code in ('imp_request', 'exp_request')), (s.created_at at time zone 'Asia/Kolkata')::date) end
                                            else public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) end) = mo.mo)$b$],
    array['public.rks_today_items()', $a$date_trunc('month', f.created_at at time zone 'Asia/Kolkata')::date = v_pm$a$,
          $b$date_trunc('month', case when public.is_rks_tenant(v_t) then case when not (coalesce(f.on_hold, false) and coalesce(f.hold_reason, '') ~* 'cancel|re-?use|resued') then public.booking_request_date(f.id) end else (f.created_at at time zone 'Asia/Kolkata')::date end)::date = v_pm$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3350: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
