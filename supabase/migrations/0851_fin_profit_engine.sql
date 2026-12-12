-- 0851 (M9 profit engine, part 2 of 3): THE profit calculation. Every Finance screen reads its profit, GP, rebate and exchange
-- figures from the functions below and works none of them out itself. Needs 0850. Written by the Finance thread; NOT RUN.
-- Proof: 0851_proof.sql (BEGIN ... ROLLBACK, read-only, three real RKS bookings picked at run time).
--
-- ── The rules (Siddharth's P&L review, all final) ─────────────────────────────────────────────────────────────────────────────
--  R2  Only ISSUED Tax Invoices, Debit Notes and Credit Notes count; credit notes subtract. Issued = locked in the ERP
--      (locked_at set), or brought in from Zoho and past Draft there. Deleted, cancelled, void and test documents never count.
--  R3  Proformas are shown apart as "billed on proforma" and never counted.
--  R5  Cost comes only from vendor bills matched in Zoho (fin_bill_matched: a Zoho bill exists and Zoho shows it past Draft, not
--      Void). Every other bill (not Rejected) is on the "Bills not yet matched in Zoho" list (fin_unmatched_bills).
--  R6  One profit month per booking: the month of its first issued Tax Invoice, else the month of its ETA (pod_eta). A booking
--      with neither has no profit month: it is in no period total and shows on the Leakage list.
--  R7  Exchange rate = that day's rate in fx_rates (same company, same day, same currency) and nothing else. No rate that day =
--      the line is left out of the total and counted in no_rate. Never the nearest day, never the rate typed on a document.
--      "That day" is the document date (invoice date, bill date, receipt date, payment date). Estimates use the booking's
--      profit day (first Tax Invoice date, else ETA), else the day the booking was made.
--  R8  Rebate = (paid to line - buy) x containers, per container type, from the agent rates (0850). Prepaid bookings
--      (MBL freight terms, else freight terms, = Prepaid) are paid to the agent and carry no rebate. Same rule as the agent SOA (0853).
--  R9  Customer profit follows the INVOICE party: revenue goes to the party on each document; a booking's cost is shared between
--      its invoice parties in proportion to their revenue. The booking's "customer" is the invoice party with the most revenue.
--  R10 Every amount is a money object: {"inr": whole amount in rupees, "usd": whole amount in dollars, "usd_part": the part that was
--      billed or paid in dollars (USD), "no_rate": lines left out for want of that day's rate}. One INR total, the USD part beside it.
--  R11 Admin only, enforced here: every public function is SECURITY DEFINER, refuses anyone who is not an Admin of the companies
--      asked for (fin_tenants), and is revoked from public and anon. The internal _fin_* sets are revoked from everyone.
--
-- ── Public functions (inputs → outputs) ───────────────────────────────────────────────────────────────────────────────────────
--  fin_booking_profit(p_company text, p_from date, p_to date, p_booking uuid default null)
--      p_company: 'rks' | 'kinetic' | 'fedrex' | 'all'. p_from / p_to: any day in the first / last profit month (null = open).
--      p_booking: one booking (company and period ignored; the caller must be Admin of its company).
--      → one row per booking in the period: booking_id, ref, company_id, company, profit_month, customer, customer_id,
--        booking_customer, service, lane, agent_id, agent, containers, teu, prepaid,
--        est_revenue, est_cost, est_rebate, est_gp            (estimated, from the agent rates: gp = sell - buy + rebate)
--        revenue, cost, gp, has_actual                         (actual: issued documents less bills matched in Zoho)
--        proforma, unmatched_bills, unmatched_cost             (shown apart, never counted)
--        paid_to_line, buy, rebate, fx_gain_loss               (rebate = (paid - buy) x containers; fx from fin_fx_gain_loss)
--  fin_company_pnl(p_company text, p_from date, p_to date)
--      → one row per company and profit month, plus one row per company with month = null (the period total) and one row with
--        company_id = null, company = 'all' and month = null (all companies asked for): bookings, teu, revenue, cost, gp, est_gp, proforma,
--        rebate, unmatched_cost, fx_gain_loss, booking_ids.
--  fin_unmatched_bills(p_company text, p_from date default null, p_to date default null)
--      → bills not yet matched in Zoho (bill date in the period when given): bill_id, booking_id, booking_ref, company, vendor,
--        bill_no, bill_date, currency, amount, amount_money, zoho_bill_no, zoho_status, reason.
--  fin_fx_gain_loss(p_company text, p_from date, p_to date)
--      → one row per foreign-currency document settled in the period (receipt date / bill payment date): booking_id, ref,
--        party, doc_type ('Invoice' | 'Bill'), doc_id, doc_no, currency, amount, rate_booked (that day's rate on the document
--        date), rate_settled (that day's rate on the settling date), gain_loss (money), no_rate.
--  fin_owner_figures(p_company text, p_today date)
--      → jsonb {gp, gp_per_teu, overdue, payables_due_week: {now, before}, net_profit: null (needs Zoho overheads),
--        teu: {now, before}, month, last_month}. "before" = last month (overdue: as of the last day of last month;
--        payables: the week from the same day last month).
--  fin_open_receivables(p_company text, p_day date) / fin_open_payables(p_company text, p_day date)
--      → open issued Tax Invoices / Debit Notes, and open vendor bills, as of a day, each with its balance as money.
--  Money helpers (no data, granted): fin_m, fin_m_add, fin_m_sub, fin_m_div, aggregate fin_m_sum(jsonb).

-- ── Money helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_m(p_inr numeric, p_usd numeric, p_usd_part numeric, p_no_rate bigint) returns jsonb
language sql immutable set search_path to 'public' as $$
  select jsonb_build_object('inr', round(coalesce(p_inr, 0), 2), 'usd', round(coalesce(p_usd, 0), 2), 'usd_part', round(coalesce(p_usd_part, 0), 2), 'no_rate', coalesce(p_no_rate, 0))
$$;

create or replace function public.fin_m_add(a jsonb, b jsonb) returns jsonb
language sql immutable set search_path to 'public' as $$
  select public.fin_m(coalesce((a->>'inr')::numeric, 0) + coalesce((b->>'inr')::numeric, 0), coalesce((a->>'usd')::numeric, 0) + coalesce((b->>'usd')::numeric, 0),
                      coalesce((a->>'usd_part')::numeric, 0) + coalesce((b->>'usd_part')::numeric, 0), coalesce((a->>'no_rate')::bigint, 0) + coalesce((b->>'no_rate')::bigint, 0))
$$;

create or replace function public.fin_m_sub(a jsonb, b jsonb) returns jsonb
language sql immutable set search_path to 'public' as $$
  select public.fin_m(coalesce((a->>'inr')::numeric, 0) - coalesce((b->>'inr')::numeric, 0), coalesce((a->>'usd')::numeric, 0) - coalesce((b->>'usd')::numeric, 0),
                      coalesce((a->>'usd_part')::numeric, 0) - coalesce((b->>'usd_part')::numeric, 0), coalesce((a->>'no_rate')::bigint, 0) + coalesce((b->>'no_rate')::bigint, 0))
$$;

-- a money object divided by a number (GP per TEU); null when the divisor is 0
create or replace function public.fin_m_div(a jsonb, d numeric) returns jsonb
language sql immutable set search_path to 'public' as $$
  select case when coalesce(d, 0) = 0 then null else
    public.fin_m(coalesce((a->>'inr')::numeric, 0) / d, coalesce((a->>'usd')::numeric, 0) / d, coalesce((a->>'usd_part')::numeric, 0) / d, coalesce((a->>'no_rate')::bigint, 0)) end
$$;

drop aggregate if exists public.fin_m_sum(jsonb);
create aggregate public.fin_m_sum(jsonb) (sfunc = public.fin_m_add, stype = jsonb, initcond = '{"inr": 0, "usd": 0, "usd_part": 0, "no_rate": 0}');

-- ── Companies a call covers (raises for anyone who is not Admin there) ─────────────────────────────────────────────────────────
create or replace function public.fin_kind(p_tenant uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select case when t.name ilike 'rks%' then 'rks' when t.name ilike 'fedrex%' then 'fedrex' else 'kinetic' end from public.tenants t where t.id = p_tenant
$$;

create or replace function public.fin_tenants(p_company text) returns uuid[]
language plpgsql stable security definer set search_path to 'public' as $$
declare v_kind text := lower(coalesce(nullif(trim(p_company), ''), 'rks')); v uuid[];
begin
  if auth.uid() is null then raise exception 'Finance is for Admins only.' using errcode = 'insufficient_privilege'; end if;
  if v_kind not in ('rks', 'kinetic', 'fedrex', 'all') then
    raise exception 'Choose RKS, Kinetic, Fedrex or all companies.' using errcode = 'invalid_parameter_value';
  end if;
  select coalesce(array_agg(t.id), '{}') into v from public.tenants t
   where public.is_company_admin(t.id) and (v_kind = 'all' or public.fin_kind(t.id) = v_kind);
  if cardinality(v) = 0 then raise exception 'Finance is for Admins only.' using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;

-- ── Small rules, each in one place ──────────────────────────────────────────────────────────────────────────────────────────────
-- R2: is a sales document issued?
create or replace function public.fin_doc_issued(p_locked timestamptz, p_made_in_erp boolean, p_zoho_status text, p_status text,
                                                 p_deleted timestamptz, p_cancelled timestamptz, p_test boolean) returns boolean
language sql immutable set search_path to 'public' as $$
  select p_deleted is null and p_cancelled is null and not coalesce(p_test, false)
     and coalesce(p_status, '') not in ('Cancelled', 'Void')
     and (p_locked is not null or (not coalesce(p_made_in_erp, true) and lower(coalesce(p_zoho_status, 'draft')) not in ('', 'draft', 'void')))
$$;

-- R5: is a vendor bill matched in Zoho?
create or replace function public.fin_bill_matched(p_bill uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.zoho_bills z where z.bill_id = p_bill and nullif(trim(z.zoho_bill_id), '') is not null
                   and lower(coalesce(z.zoho_status, 'draft')) not in ('', 'draft', 'void'))
$$;

-- R7: that day's rate (INR for 1 unit), or null
create or replace function public.fin_rate(p_tenant uuid, p_currency text, p_day date) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select case when coalesce(p_currency, 'INR') = 'INR' then 1::numeric
              else (select r.rate_inr from public.fx_rates r where r.tenant_id = p_tenant and r.currency = p_currency and r.rate_date = p_day and r.rate_inr > 0) end
$$;

-- ── Internal sets (revoked from everyone; read only by the functions below) ─────────────────────────────────────────────────────
-- One row per booking of the companies given, with its profit month (R6), TEU (same rule as Reports, 0791) and prepaid flag (R8).
create or replace function public._fin_bookings(p_tenants uuid[])
returns table (booking_id uuid, tenant_id uuid, company text, ref text, booking_customer text, service text, lane text, agent_id text, agent text,
               containers int, teu numeric, prepaid boolean, first_tax_invoice date, eta date, profit_day date, profit_month date,
               sailed date, made date, status text)
language sql stable security definer set search_path to 'public' as $$
  select s.id, s.tenant_id, public.fin_kind(s.tenant_id), s.ref, coalesce(nullif(trim(s.customer_name), ''), '—'),
         coalesce(nullif(concat_ws(' ', nullif(trim(s.booking_type), ''), nullif(trim(s.mode), '')), ''), 'Other'),
         concat(coalesce(nullif(trim(coalesce(s.port_of_loading, s.origin)), ''), '—'), ' → ', coalesce(nullif(trim(s.destination), ''), '—')),
         coalesce(s.agent_ref::text, nullif(trim(s.agent_id), '')),
         coalesce(a.name, nullif(trim(s.agent_name), ''), nullif(trim(s.origin_agent_name), ''), 'No agent'),
         x.cont, x.teu, coalesce(nullif(trim(s.mbl_freight_terms), ''), s.freight_terms) = 'Prepaid',
         ti.d, s.pod_eta::date, coalesce(ti.d, s.pod_eta::date), date_trunc('month', coalesce(ti.d, s.pod_eta::date))::date,
         coalesce(s.pol_etd::date, s.etd::date), (s.created_at at time zone 'Asia/Kolkata')::date, coalesce(nullif(trim(s.workflow_status), ''), 'Open')
    from public.ff_shipments s
    left join public.agents a on a.id = s.agent_ref  -- the booking's agent (same link as the agent SOA)
    left join lateral (
      select min(i.invoice_date) as d from public.invoices i
       where i.ff_shipment_id = s.id and i.type = 'AR' and i.doc_kind = 'Tax Invoice'
         and public.fin_doc_issued(i.locked_at, i.made_in_erp, i.zoho_status, i.status, i.deleted_at, i.cancelled_at, i.is_test)) ti on true
    left join lateral (
      select count(*) as n, sum(public.ops_teu_factor(c.size_type::text)) as t, count(*) filter (where public.ops_teu_factor(c.size_type::text) > 0) as typed
        from public.ff_containers c where c.ff_shipment_id = s.id) c on true
    cross join lateral (
      select greatest(coalesce(c.n, 0), public.ops_lead_int(s.number_of_containers::text))::int as cont,
             greatest(public.ops_teu_factor(concat_ws(' ', s.size_of_container::text, s.container_type::text)),
                      public.ops_teu_factor(s.container_type::text), public.ops_teu_factor(s.size_of_container::text)) as own) y
    cross join lateral (select y.cont, (coalesce(c.t, 0) + greatest(y.cont - coalesce(c.typed, 0), 0) * y.own)::numeric as teu) x
   where s.tenant_id = any(p_tenants) and s.deleted_at is null and not coalesce(s.is_test, false)
$$;

-- Every money line the engine counts or shows, in its own currency, with that day's rupee and dollar value (null = no rate).
--   kind: revenue (issued TI / DN, CN negative) | proforma | cost (bill matched in Zoho) | cost_unmatched |
--         est_sell | est_buy | est_paid | est_rebate (agent rates x containers of that type)
create or replace function public._fin_lines(p_tenants uuid[])
returns table (booking_id uuid, tenant_id uuid, kind text, doc_id uuid, doc_no text, party_id uuid, party text, day date,
               currency text, amount numeric, qty numeric, inr numeric, usd numeric, detail text)
language sql stable security definer set search_path to 'public' as $$
  with b as (select * from public._fin_bookings(p_tenants)),
  docs as (
    select i.ff_shipment_id as bid, i.tenant_id, case when i.doc_kind = 'Proforma' then 'proforma' else 'revenue' end as kind, i.id as doc_id,
           coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.zoho_invoice_number, ''), nullif(i.proforma_no, ''), '—') as doc_no,
           i.party_id, coalesce(nullif(trim(i.party_name), ''), 'Unknown') as party, i.invoice_date as day,
           -- 0211: a line saved before line currencies (no inr_amount) is in the invoice's currency
           case when l.inr_amount is null then coalesce(i.currency, 'INR') else coalesce(l.currency, 'INR') end as currency,
           (case when i.doc_kind = 'Credit Note' then -1 else 1 end) *
           case when l.inr_amount is null then coalesce(nullif(l.amount, 0), l.qty * l.rate) - coalesce(l.discount, 0)
                else l.qty * l.rate * (1 - coalesce(l.discount_pct, case when l.amount > 0 then l.discount / l.amount * 100 else 0 end) / 100) end as amount,
           null::numeric as qty, i.doc_kind as detail
      from public.invoices i
      join public.invoice_lines l on l.invoice_id = i.id
     where i.tenant_id = any(p_tenants) and i.ff_shipment_id in (select b.booking_id from b) and i.type = 'AR'
       and ((i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note')
             and public.fin_doc_issued(i.locked_at, i.made_in_erp, i.zoho_status, i.status, i.deleted_at, i.cancelled_at, i.is_test))
         or (i.doc_kind = 'Proforma' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false)
             and coalesce(i.status, '') not in ('Cancelled', 'Void')))),
  bills as (
    select v.ff_shipment_id as bid, v.tenant_id, case when public.fin_bill_matched(v.id) then 'cost' else 'cost_unmatched' end as kind, v.id as doc_id,
           coalesce(nullif(v.bill_no, ''), '—') as doc_no, null::uuid as party_id, coalesce(nullif(trim(v.vendor_name), ''), 'Unknown') as party, v.bill_date as day,
           coalesce(v.currency, 'INR') as currency, v.amount, null::numeric as qty, v.status as detail
      from public.vendor_bills v
     where v.tenant_id = any(p_tenants) and v.ff_shipment_id in (select b.booking_id from b) and coalesce(v.status, '') <> 'Rejected'),
  est as (
    select r.ff_shipment_id as bid, b.tenant_id, k.kind, r.id as doc_id, r.container_type as doc_no, null::uuid as party_id, b.agent as party,
           coalesce(b.profit_day, b.made) as day, coalesce(r.currency, 'USD') as currency, k.amount, q.n as qty, r.container_type || ' x ' || q.n as detail
      from public.ff_agent_rates r
      join b on b.booking_id = r.ff_shipment_id
      cross join lateral (select coalesce(nullif((select count(*) from public.ff_containers c where c.ff_shipment_id = r.ff_shipment_id and c.size_type = r.container_type), 0),
                                          r.saved_qty, 0)::numeric as n) q
      cross join lateral (values
        ('est_sell', q.n * r.sell_rate),
        ('est_buy', q.n * r.buy_rate),
        ('est_paid', q.n * coalesce(r.line_paid_rate, r.buy_rate + r.rebate_rate)),
        ('est_rebate', case when b.prepaid then 0 else q.n * (coalesce(r.line_paid_rate, r.buy_rate + r.rebate_rate) - r.buy_rate) end)) k(kind, amount)
     where q.n > 0),
  allx as (select * from docs union all select * from bills union all select * from est)
  select x.bid, x.tenant_id, x.kind, x.doc_id, x.doc_no, x.party_id, x.party, x.day, x.currency, x.amount, x.qty,
         case when x.currency = 'INR' then x.amount else x.amount * rc.r end as inr,
         case when x.currency = 'USD' then x.amount when ru.r is not null then (case when x.currency = 'INR' then x.amount else x.amount * rc.r end) / ru.r end as usd,
         x.detail
    from allx x
    cross join lateral (select public.fin_rate(x.tenant_id, x.currency, x.day) as r) rc
    cross join lateral (select public.fin_rate(x.tenant_id, 'USD', x.day) as r) ru
$$;

-- Exchange gain / loss per settled foreign-currency document (R7 on both days).
--   Invoice (Tax Invoice / Debit Note): each receipt in the invoice currency: amount x (rate on receipt day - rate on invoice day).
--   Bill: a paid USD bill: amount x (rate on bill day - rate on payment day).
create or replace function public._fin_fx(p_tenants uuid[])
returns table (booking_id uuid, tenant_id uuid, party text, doc_type text, doc_id uuid, doc_no text, currency text, settled_on date,
               amount numeric, rate_booked numeric, rate_settled numeric, gain_inr numeric, usd_rate numeric)
language sql stable security definer set search_path to 'public' as $$
  select i.ff_shipment_id, i.tenant_id, coalesce(nullif(trim(i.party_name), ''), 'Unknown'), 'Invoice', i.id,
         coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.zoho_invoice_number, ''), '—'), i.currency, r.received_on,
         r.amount + coalesce(r.tds_amount, 0), public.fin_rate(i.tenant_id, i.currency, i.invoice_date), public.fin_rate(i.tenant_id, i.currency, r.received_on),
         (r.amount + coalesce(r.tds_amount, 0)) * (public.fin_rate(i.tenant_id, i.currency, r.received_on) - public.fin_rate(i.tenant_id, i.currency, i.invoice_date)),
         public.fin_rate(i.tenant_id, 'USD', r.received_on)
    from public.invoices i
    join public.invoice_receipts r on r.invoice_id = i.id and r.voided_at is null and not coalesce(r.is_test, false) and r.currency = i.currency
   where i.tenant_id = any(p_tenants) and i.type = 'AR' and coalesce(i.currency, 'INR') <> 'INR' and i.doc_kind in ('Tax Invoice', 'Debit Note')
     and public.fin_doc_issued(i.locked_at, i.made_in_erp, i.zoho_status, i.status, i.deleted_at, i.cancelled_at, i.is_test)
  union all
  select v.ff_shipment_id, v.tenant_id, coalesce(nullif(trim(v.vendor_name), ''), 'Unknown'), 'Bill', v.id, coalesce(nullif(v.bill_no, ''), '—'), v.currency,
         (v.paid_at at time zone 'Asia/Kolkata')::date, v.amount,
         public.fin_rate(v.tenant_id, v.currency, v.bill_date), public.fin_rate(v.tenant_id, v.currency, (v.paid_at at time zone 'Asia/Kolkata')::date),
         v.amount * (public.fin_rate(v.tenant_id, v.currency, v.bill_date) - public.fin_rate(v.tenant_id, v.currency, (v.paid_at at time zone 'Asia/Kolkata')::date)),
         public.fin_rate(v.tenant_id, 'USD', (v.paid_at at time zone 'Asia/Kolkata')::date)
    from public.vendor_bills v
   where v.tenant_id = any(p_tenants) and coalesce(v.currency, 'INR') <> 'INR' and v.paid_at is not null and coalesce(v.status, '') <> 'Rejected'
$$;

revoke all on function public._fin_bookings(uuid[]) from public, anon, authenticated;
revoke all on function public._fin_lines(uuid[]) from public, anon, authenticated;
revoke all on function public._fin_fx(uuid[]) from public, anon, authenticated;
revoke all on function public.fin_tenants(text) from public, anon, authenticated;
revoke all on function public.fin_kind(uuid) from public, anon, authenticated;
revoke all on function public.fin_bill_matched(uuid) from public, anon, authenticated;
revoke all on function public.fin_rate(uuid, text, date) from public, anon, authenticated;

-- ── Public: booking profit (the one calculation) ────────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_booking_profit(p_company text, p_from date, p_to date, p_booking uuid default null)
returns table (booking_id uuid, ref text, company_id uuid, company text, profit_month date, customer text, customer_id uuid, booking_customer text,
               service text, lane text, agent_id text, agent text, containers int, teu numeric, prepaid boolean,
               est_revenue jsonb, est_cost jsonb, est_rebate jsonb, est_gp jsonb,
               revenue jsonb, cost jsonb, gp jsonb, has_actual boolean,
               proforma jsonb, unmatched_bills int, unmatched_cost jsonb,
               paid_to_line jsonb, buy jsonb, rebate jsonb, fx_gain_loss jsonb)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid[]; v_one uuid;
begin
  if p_booking is not null then
    select s.tenant_id into v_one from public.ff_shipments s where s.id = p_booking;
    if v_one is null or auth.uid() is null or not public.is_company_admin(v_one) then
      raise exception 'Finance is for Admins only.' using errcode = 'insufficient_privilege';
    end if;
    v_t := array[v_one];
  else
    v_t := public.fin_tenants(p_company);
  end if;
  return query
  with b as (
    select * from public._fin_bookings(v_t) x
     where (p_booking is not null and x.booking_id = p_booking)
        or (p_booking is null and x.profit_month is not null
            and (p_from is null or x.profit_month >= date_trunc('month', p_from)::date)
            and (p_to is null or x.profit_month <= date_trunc('month', p_to)::date))),
  l as (select * from public._fin_lines(v_t) y where y.booking_id in (select b.booking_id from b)),
  agg as (
    select l.booking_id,
      public.fin_m(sum(l.inr) filter (where l.kind = 'revenue'), sum(l.usd) filter (where l.kind = 'revenue'), sum(l.amount) filter (where l.kind = 'revenue' and l.currency = 'USD'), count(*) filter (where l.kind = 'revenue' and (l.inr is null or l.usd is null))) as rev,
      public.fin_m(sum(l.inr) filter (where l.kind = 'cost'), sum(l.usd) filter (where l.kind = 'cost'), sum(l.amount) filter (where l.kind = 'cost' and l.currency = 'USD'), count(*) filter (where l.kind = 'cost' and (l.inr is null or l.usd is null))) as cst,
      public.fin_m(sum(l.inr) filter (where l.kind = 'proforma'), sum(l.usd) filter (where l.kind = 'proforma'), sum(l.amount) filter (where l.kind = 'proforma' and l.currency = 'USD'), count(*) filter (where l.kind = 'proforma' and (l.inr is null or l.usd is null))) as pro,
      public.fin_m(sum(l.inr) filter (where l.kind = 'cost_unmatched'), sum(l.usd) filter (where l.kind = 'cost_unmatched'), sum(l.amount) filter (where l.kind = 'cost_unmatched' and l.currency = 'USD'), count(*) filter (where l.kind = 'cost_unmatched' and (l.inr is null or l.usd is null))) as unm,
      count(distinct l.doc_id) filter (where l.kind = 'cost_unmatched')::int as unm_n,
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_sell'), sum(l.usd) filter (where l.kind = 'est_sell'), sum(l.amount) filter (where l.kind = 'est_sell' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_sell' and (l.inr is null or l.usd is null))) as es,
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_buy'), sum(l.usd) filter (where l.kind = 'est_buy'), sum(l.amount) filter (where l.kind = 'est_buy' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_buy' and (l.inr is null or l.usd is null))) as eb,
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_paid'), sum(l.usd) filter (where l.kind = 'est_paid'), sum(l.amount) filter (where l.kind = 'est_paid' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_paid' and (l.inr is null or l.usd is null))) as ep,
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_rebate'), sum(l.usd) filter (where l.kind = 'est_rebate'), sum(l.amount) filter (where l.kind = 'est_rebate' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_rebate' and (l.inr is null or l.usd is null))) as er,
      bool_or(l.kind in ('revenue', 'cost')) as has_act
    from l group by l.booking_id),
  party as (
    select distinct on (l.booking_id) l.booking_id, l.party_id, l.party
      from l where l.kind = 'revenue'
     group by l.booking_id, l.party_id, l.party
     order by l.booking_id, sum(coalesce(l.inr, 0)) desc, l.party),
  fx as (
    select f.booking_id, public.fin_m(sum(f.gain_inr), sum(f.gain_inr / f.usd_rate), 0, count(*) filter (where f.gain_inr is null or f.usd_rate is null)) as g
      from public._fin_fx(v_t) f where f.booking_id in (select b.booking_id from b) group by f.booking_id)
  select b.booking_id, b.ref, b.tenant_id, b.company, b.profit_month, coalesce(p.party, b.booking_customer), p.party_id, b.booking_customer,
         b.service, b.lane, b.agent_id, b.agent, b.containers, b.teu, b.prepaid,
         coalesce(a.es, public.fin_m(0, 0, 0, 0)), coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.er, public.fin_m(0, 0, 0, 0)),
         public.fin_m_add(public.fin_m_sub(coalesce(a.es, public.fin_m(0, 0, 0, 0)), coalesce(a.eb, public.fin_m(0, 0, 0, 0))), coalesce(a.er, public.fin_m(0, 0, 0, 0))),
         coalesce(a.rev, public.fin_m(0, 0, 0, 0)), coalesce(a.cst, public.fin_m(0, 0, 0, 0)),
         public.fin_m_sub(coalesce(a.rev, public.fin_m(0, 0, 0, 0)), coalesce(a.cst, public.fin_m(0, 0, 0, 0))), coalesce(a.has_act, false),
         coalesce(a.pro, public.fin_m(0, 0, 0, 0)), coalesce(a.unm_n, 0), coalesce(a.unm, public.fin_m(0, 0, 0, 0)),
         coalesce(a.ep, public.fin_m(0, 0, 0, 0)), coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.er, public.fin_m(0, 0, 0, 0)),
         coalesce(fx.g, public.fin_m(0, 0, 0, 0))
    from b
    left join agg a on a.booking_id = b.booking_id
    left join party p on p.booking_id = b.booking_id
    left join fx on fx.booking_id = b.booking_id
   where p_booking is not null or a.booking_id is not null
   order by b.profit_month, b.ref;
end $$;

-- ── Public: company P&L by profit month ─────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_company_pnl(p_company text, p_from date, p_to date)
returns table (company_id uuid, company text, month date, bookings int, teu numeric, revenue jsonb, cost jsonb, gp jsonb, est_gp jsonb,
               proforma jsonb, rebate jsonb, unmatched_cost jsonb, fx_gain_loss jsonb, booking_ids uuid[])
language sql stable security definer set search_path to 'public' as $$
  with r as (select * from public.fin_booking_profit(p_company, p_from, p_to))
  select r.company_id, case when grouping(r.company_id) = 1 then 'all' else min(r.company) end, r.profit_month, count(*)::int, sum(r.teu), public.fin_m_sum(r.revenue), public.fin_m_sum(r.cost), public.fin_m_sum(r.gp),
         public.fin_m_sum(r.est_gp), public.fin_m_sum(r.proforma), public.fin_m_sum(r.rebate), public.fin_m_sum(r.unmatched_cost), public.fin_m_sum(r.fx_gain_loss),
         array_agg(r.booking_id order by r.ref)
    from r
   group by grouping sets ((r.company_id, r.profit_month), (r.company_id), ())
   order by r.company_id nulls last, r.profit_month nulls last
$$;

-- ── Public: bills not yet matched in Zoho (R5) ──────────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_unmatched_bills(p_company text, p_from date default null, p_to date default null)
returns table (bill_id uuid, booking_id uuid, booking_ref text, company text, vendor text, bill_no text, bill_date date, currency text, amount numeric,
               amount_money jsonb, zoho_bill_no text, zoho_status text, reason text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid[] := public.fin_tenants(p_company);
begin
  return query
  select v.id, v.ff_shipment_id, s.ref, public.fin_kind(v.tenant_id), coalesce(nullif(trim(v.vendor_name), ''), 'Unknown'), v.bill_no, v.bill_date, coalesce(v.currency, 'INR'), v.amount,
         public.fin_m(v.amount * rc.r, case when v.currency = 'USD' then v.amount when ru.r is not null then v.amount * rc.r / ru.r end,
                      case when v.currency = 'USD' then v.amount else 0 end, case when rc.r is null or (v.currency <> 'USD' and ru.r is null) then 1 else 0 end),
         coalesce(z.zoho_bill_number, z.zoho_bill_id, ''), coalesce(z.zoho_status, ''),
         case when z.bill_id is null then 'Not sent to Zoho'
              when nullif(trim(z.zoho_bill_id), '') is null then 'Sent to Zoho, no Zoho bill yet'
              when lower(coalesce(z.zoho_status, 'draft')) = 'void' then 'Void in Zoho'
              else 'Still a draft in Zoho' end
    from public.vendor_bills v
    left join public.ff_shipments s on s.id = v.ff_shipment_id
    left join public.zoho_bills z on z.bill_id = v.id
    cross join lateral (select public.fin_rate(v.tenant_id, coalesce(v.currency, 'INR'), v.bill_date) as r) rc
    cross join lateral (select public.fin_rate(v.tenant_id, 'USD', v.bill_date) as r) ru
   where v.tenant_id = any(v_t) and coalesce(v.status, '') <> 'Rejected' and not public.fin_bill_matched(v.id)
     and (s.id is null or (s.deleted_at is null and not coalesce(s.is_test, false)))
     and (p_from is null or v.bill_date >= p_from) and (p_to is null or v.bill_date <= p_to)
   order by v.bill_date desc, v.bill_no;
end $$;

-- ── Public: exchange gain / loss (R7) ───────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_fx_gain_loss(p_company text, p_from date, p_to date)
returns table (booking_id uuid, ref text, party text, doc_type text, doc_id uuid, doc_no text, currency text, amount numeric,
               rate_booked numeric, rate_settled numeric, gain_loss jsonb, no_rate boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid[] := public.fin_tenants(p_company);
begin
  return query
  select f.booking_id, s.ref, f.party, f.doc_type, f.doc_id, f.doc_no, f.currency, sum(f.amount),
         -- one booked rate per document; the settled rate is the amount-weighted rate of its receipts (null when any is missing)
         min(f.rate_booked),
         case when bool_and(f.rate_settled is not null) then round(sum(f.amount * f.rate_settled) / nullif(sum(f.amount), 0), 4) end,
         public.fin_m(sum(f.gain_inr), sum(f.gain_inr / f.usd_rate), 0, count(*) filter (where f.gain_inr is null or f.usd_rate is null)),
         bool_or(f.gain_inr is null)
    from public._fin_fx(v_t) f
    left join public.ff_shipments s on s.id = f.booking_id
   where (p_from is null or f.settled_on >= p_from) and (p_to is null or f.settled_on <= p_to)
     and (s.id is null or (s.deleted_at is null and not coalesce(s.is_test, false)))
   group by f.booking_id, s.ref, f.party, f.doc_type, f.doc_id, f.doc_no, f.currency
   order by min(f.settled_on), f.doc_no;
end $$;

-- ── Public: open receivables and payables as of a day ───────────────────────────────────────────────────────────────────────────
-- Receivable balance (document currency) = total - receipts (with TDS) up to that day; a document marked paid on or before the day is closed.
create or replace function public.fin_open_receivables(p_company text, p_day date)
returns table (doc_id uuid, booking_id uuid, ref text, company text, party text, party_id uuid, doc_kind text, doc_no text, invoice_date date, due_date date,
               currency text, total numeric, balance numeric, balance_money jsonb, days_overdue int)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid[] := public.fin_tenants(p_company);
begin
  return query
  select i.id, i.ff_shipment_id, s.ref, public.fin_kind(i.tenant_id), coalesce(nullif(trim(i.party_name), ''), 'Unknown'), i.party_id, i.doc_kind,
         coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.zoho_invoice_number, ''), '—'), i.invoice_date, i.due_date, coalesce(i.currency, 'INR'),
         x.total, x.bal,
         public.fin_m(x.bal * rc.r, case when i.currency = 'USD' then x.bal when ru.r is not null then x.bal * rc.r / ru.r end,
                      case when i.currency = 'USD' then x.bal else 0 end, case when rc.r is null or (coalesce(i.currency, 'INR') <> 'USD' and ru.r is null) then 1 else 0 end),
         case when i.due_date < p_day then (p_day - i.due_date) else 0 end
    from public.invoices i
    left join public.ff_shipments s on s.id = i.ff_shipment_id
    cross join lateral (select coalesce(i.grand_total, i.total_inr, 0) as total) t
    cross join lateral (select coalesce(sum(r.amount + coalesce(r.tds_amount, 0)), 0) as got from public.invoice_receipts r
                         where r.invoice_id = i.id and r.voided_at is null and not coalesce(r.is_test, false) and r.received_on <= p_day) g
    cross join lateral (select t.total, case when i.paid_at is not null and (i.paid_at at time zone 'Asia/Kolkata')::date <= p_day then 0 else greatest(t.total - g.got, 0) end as bal) x
    cross join lateral (select public.fin_rate(i.tenant_id, coalesce(i.currency, 'INR'), i.invoice_date) as r) rc
    cross join lateral (select public.fin_rate(i.tenant_id, 'USD', i.invoice_date) as r) ru
   where i.tenant_id = any(v_t) and i.type = 'AR' and i.doc_kind in ('Tax Invoice', 'Debit Note') and i.invoice_date <= p_day
     and public.fin_doc_issued(i.locked_at, i.made_in_erp, i.zoho_status, i.status, i.deleted_at, i.cancelled_at, i.is_test)
     and (s.id is null or not coalesce(s.is_test, false))
     and x.bal > 0.005
   order by i.due_date nulls last, i.invoice_date;
end $$;

-- Payable balance = amount less the part paid (paid_inr / amount_inr) up to that day; a bill paid on or before the day is closed.
create or replace function public.fin_open_payables(p_company text, p_day date)
returns table (bill_id uuid, booking_id uuid, ref text, company text, vendor text, bill_no text, bill_date date, due_date date, currency text,
               amount numeric, balance numeric, balance_money jsonb, matched boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid[] := public.fin_tenants(p_company);
begin
  return query
  select v.id, v.ff_shipment_id, s.ref, public.fin_kind(v.tenant_id), coalesce(nullif(trim(v.vendor_name), ''), 'Unknown'), v.bill_no, v.bill_date, v.due_date,
         coalesce(v.currency, 'INR'), v.amount, x.bal,
         public.fin_m(x.bal * rc.r, case when v.currency = 'USD' then x.bal when ru.r is not null then x.bal * rc.r / ru.r end,
                      case when v.currency = 'USD' then x.bal else 0 end, case when rc.r is null or (coalesce(v.currency, 'INR') <> 'USD' and ru.r is null) then 1 else 0 end),
         public.fin_bill_matched(v.id)
    from public.vendor_bills v
    left join public.ff_shipments s on s.id = v.ff_shipment_id
    cross join lateral (select case when v.paid_at is not null and (v.paid_at at time zone 'Asia/Kolkata')::date <= p_day then 0
                                    else round(v.amount * greatest(1 - coalesce(v.paid_inr, 0) / nullif(v.amount_inr, 0), 0), 2) end as bal) x
    cross join lateral (select public.fin_rate(v.tenant_id, coalesce(v.currency, 'INR'), v.bill_date) as r) rc
    cross join lateral (select public.fin_rate(v.tenant_id, 'USD', v.bill_date) as r) ru
   where v.tenant_id = any(v_t) and coalesce(v.status, '') not in ('Rejected', 'Paid') and v.bill_date <= p_day
     and (s.id is null or not coalesce(s.is_test, false))
     and coalesce(x.bal, v.amount) > 0.005
   order by v.due_date nulls last, v.bill_date;
end $$;

-- ── Public: the owner's six figures (Finance home) ──────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_owner_figures(p_company text, p_today date)
returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_t uuid[] := public.fin_tenants(p_company);
  m0 date := date_trunc('month', p_today)::date;
  m1 date := (date_trunc('month', p_today) - interval '1 month')::date;
  d1 date := (p_today - interval '1 month')::date;
  eolm date := (date_trunc('month', p_today) - interval '1 day')::date;
  gp0 jsonb; gp1 jsonb; teu0 numeric; teu1 numeric; od0 jsonb; od1 jsonb; pay0 jsonb; pay1 jsonb;
begin
  select public.fin_m_sum(r.gp) filter (where r.profit_month = m0), public.fin_m_sum(r.gp) filter (where r.profit_month = m1),
         coalesce(sum(r.teu) filter (where r.profit_month = m0), 0), coalesce(sum(r.teu) filter (where r.profit_month = m1), 0)
    into gp0, gp1, teu0, teu1
    from public.fin_booking_profit(p_company, m1, m0) r;
  select public.fin_m_sum(o.balance_money) filter (where o.due_date < p_today) into od0 from public.fin_open_receivables(p_company, p_today) o;
  select public.fin_m_sum(o.balance_money) filter (where o.due_date < eolm) into od1 from public.fin_open_receivables(p_company, eolm) o;
  select public.fin_m_sum(o.balance_money) filter (where o.due_date between p_today and p_today + 6) into pay0 from public.fin_open_payables(p_company, p_today) o;
  select public.fin_m_sum(o.balance_money) filter (where o.due_date between d1 and d1 + 6) into pay1 from public.fin_open_payables(p_company, d1) o;
  return jsonb_build_object(
    'month', m0, 'last_month', m1, 'companies', cardinality(v_t),
    'gp', jsonb_build_object('now', coalesce(gp0, public.fin_m(0, 0, 0, 0)), 'before', coalesce(gp1, public.fin_m(0, 0, 0, 0))),
    'teu', jsonb_build_object('now', teu0, 'before', teu1),
    'gp_per_teu', jsonb_build_object('now', public.fin_m_div(coalesce(gp0, public.fin_m(0, 0, 0, 0)), teu0), 'before', public.fin_m_div(coalesce(gp1, public.fin_m(0, 0, 0, 0)), teu1)),
    'overdue', jsonb_build_object('now', coalesce(od0, public.fin_m(0, 0, 0, 0)), 'before', coalesce(od1, public.fin_m(0, 0, 0, 0))),
    'payables_due_week', jsonb_build_object('now', coalesce(pay0, public.fin_m(0, 0, 0, 0)), 'before', coalesce(pay1, public.fin_m(0, 0, 0, 0))),
    'net_profit', null);
end $$;

-- ── Grants (R11) ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
do $$
declare f text;
begin
  foreach f in array array[
    'public.fin_booking_profit(text, date, date, uuid)', 'public.fin_company_pnl(text, date, date)', 'public.fin_unmatched_bills(text, date, date)',
    'public.fin_fx_gain_loss(text, date, date)', 'public.fin_open_receivables(text, date)', 'public.fin_open_payables(text, date)',
    'public.fin_owner_figures(text, date)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
grant execute on function public.fin_m(numeric, numeric, numeric, bigint), public.fin_m_add(jsonb, jsonb), public.fin_m_sub(jsonb, jsonb),
  public.fin_m_div(jsonb, numeric), public.fin_doc_issued(timestamptz, boolean, text, text, timestamptz, timestamptz, boolean) to authenticated;
