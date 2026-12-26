-- A second run stops here and changes nothing; 3640_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3640 and signature = '(done)') then raise exception '3640 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3640 NVOCC profit by one rule (B1). Nothing on a screen changes by this file; it is asked only while the switch nv_profit is on.
--   _kl_nv_money(company, booking)      every amount once, as lines: income or cost, which part, the paper it comes from, INR.
--   _kl_nv_profit(company, from, to)    per booking and month: income, cost, profit and what is missing. Used by Home, Finance and the Company report.
--   kl_booking_profit(booking)          the same for one booking, for Admins.
-- Income  = our sales invoices before GST (proformas too, as at RKS; old imported invoices count as sales) + freight and locals the agent collected for us (agent SOA)
--           + a repair or detention invoice made without a booking, on the booking the container was on.
-- Cost    = slot, terminal, haulage, depot, agent's and port's share and commission (agent SOA), port charges (our containers), repairs in full, rebate to the customer.
-- Once    : an uploaded vendor invoice takes the place of the typed figure of the same part; a port invoice is not counted again through the purchases it is filed in;
--           a slot cost is not counted again through its typed buy line.
-- Month   = the month of sailing (the booking month while no sailing date is entered).
-- No booking: empty moves, repairs and SOA lines that belong to no booking are lines of their month (booking_id empty).
-- A booking with something missing is given with what is missing, and no screen counts its profit.
-- Vendor invoice types read here: slot (or freight), terminal (or local), haulage, depot, repair, port, other.

-- the rate of the day, else the last one before it, else the first one after it; null when the company has none for that currency
create function public._kl_fx_near(p_tenant uuid, p_currency text, p_day date) returns numeric language sql stable security definer set search_path to 'public' as $f$
  select case when coalesce(p_currency, 'INR') = 'INR' then 1 else coalesce(
    (select r.rate_inr from public.fx_rates r where r.tenant_id = p_tenant and r.currency = p_currency and r.rate_inr > 0 and r.rate_date <= coalesce(p_day, current_date) order by r.rate_date desc limit 1),
    (select r.rate_inr from public.fx_rates r where r.tenant_id = p_tenant and r.currency = p_currency and r.rate_inr > 0 order by r.rate_date limit 1)) end $f$;

create function public._kl_nv_day(b public.bookings) returns date language sql immutable set search_path to 'public' as $f$
  select coalesce((b.etd at time zone 'Asia/Kolkata')::date, b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date) $f$;

-- which part of the cost a typed charge or a vendor invoice type is
create function public._kl_cost_part(p text) returns text language sql immutable set search_path to 'public' as $f$
  select case when p ~* 'rebate' then 'rebate' when p ~* '(\mslot|(ocean|sea) ?freight|feeder|^freight$)' then 'slot' when p ~* '(haulage|transport|truck|\mrail|inland)' then 'haulage'
    when p ~* '(repair|damage|m ?& ?r|wash)' then 'repair' when p ~* '(depot|lolo|\mlift|empty)' then 'depot' when p ~* '(terminal|\mthc\M|^local$)' then 'terminal'
    when p ~* '(commission|agen(t|cy))' then 'agent' when p ~* '\mport\M' then 'port' else 'other' end $f$;

create function public._kl_nv_money(p_tenant uuid, p_booking uuid default null)
returns table(booking_id uuid, side text, part text, label text, doc_id uuid, doc_no text, doc_kind text, party_id uuid, party text, day date, currency text, amount numeric, inr numeric)
language sql stable security definer set search_path to 'public' as $f$
  with b as materialized (
    select x.id, public._kl_nv_day(x) dd from public.bookings x
     where x.tenant_id = p_tenant and x.module = 'nvocc' and not coalesce(x.is_test, false) and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and (p_booking is null or x.id = p_booking)),
  -- our sales invoices; one made for a repair or detention without a booking goes to the booking the container was on
  own as materialized (
    select b.id bk, i.id inv from public.invoices i join b on b.id = i.booking_id where i.tenant_id = p_tenant and i.type = 'AR'
    union
    select x.bk, x.inv from (
      select e.returned_on_booking_id bk, e.recovery_invoice_id inv from public.mnr_estimates e where e.tenant_id = p_tenant and e.recovery_invoice_id is not null
      union
      select min(d.booking_id::text)::uuid, d.invoice_id from public.dnd_billing d where d.tenant_id = p_tenant and d.invoice_id is not null and d.status <> 'cancelled' group by d.invoice_id having count(distinct d.booking_id) = 1) x
      join b on b.id = x.bk join public.invoices i on i.id = x.inv and i.tenant_id = p_tenant and i.type = 'AR' and i.booking_id is null and i.ff_shipment_id is null),
  sale as (
    select o.bk, i.id, coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.proforma_no, ''), '—') no, i.doc_kind, i.party_id, coalesce(nullif(trim(i.party_name), ''), 'Unknown') party, i.invoice_date d, coalesce(i.currency, 'INR') cur, i.bill_type bt,
           g.s * coalesce(i.subtotal, 0) amt, g.s * coalesce(i.total_inr * i.subtotal / nullif(coalesce(i.grand_total, i.total_inr), 0), 0) net
      from own o join public.invoices i on i.id = o.inv cross join lateral (select case when i.doc_kind = 'Credit Note' then -1 else 1 end s) g
     where i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void')
       and case when coalesce(i.made_in_erp, false) then i.doc_kind = 'Proforma' or i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Draft' or i.doc_kind = 'Credit Note' and i.locked_at is not null
                else i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note') end),
  ln as (
    select s.id, case when s.bt in ('detention', 'repair') then s.bt when l.particulars ~* '(ocean|sea) ?freight' and l.particulars !~* 'certificate' then 'freight' when l.particulars ~* '(detention|demurrage)' then 'detention'
                      when l.particulars ~* '(damage|repair)' and l.particulars !~* 'coverage' then 'repair' else 'local' end p, sum(coalesce(nullif(l.inr_amount, 0), l.qty * l.rate, 0)) v
      from (select distinct id, bt from sale) s join public.invoice_lines l on l.invoice_id = s.id group by 1, 2),
  lt as (select ln.id, sum(ln.v) v from ln group by 1 having sum(ln.v) <> 0),
  -- the agent SOA: lines of a booking, and lines of the month that belong to none
  soa as materialized (
    select l.booking_id bk, l.kind, l.what, l.kinetic_due, l.agent_due, s.id sid, s.ref, s.currency cur, (s.month + interval '1 month - 1 day')::date d, a.name agent
      from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id left join public.agents a on a.id = s.agent_id
     where s.tenant_id = p_tenant and not l.removed and (l.booking_id in (select b.id from b) or l.booking_id is null and p_booking is null)),
  -- vendor invoices of the booking; the ones filed by Port invoices come from there, container by container
  bill as materialized (
    select d.booking_id bk, d.id, coalesce(q.j ->> 'no', d.vendor_invoice_no, d.file_name, '—') no, coalesce(nullif(trim(d.vendor), ''), 'Unknown') party, coalesce((q.j ->> 'date')::date, d.inv_date, (d.created_at at time zone 'Asia/Kolkata')::date) d,
           case when d.kind = 'other' then 'other' else public._kl_cost_part(d.kind) end p, (q.j ->> 'net')::numeric net
      from public.sales_purchase_docs d join b on b.id = d.booking_id cross join lateral (select coalesce(public._purchase_zoho_bill(d), public._purchase_read_bill(d)) j) q
     where d.tenant_id = p_tenant and d.removed_at is null and d.confirmed_at is not null and not exists (select 1 from public.kl_port_invoices p where p.doc_id = d.id) and d.id not in (select c.doc_id from public._purchase_copies(p_tenant) c)),
  port as materialized (
    select l.booking_id bk, p.id, p.invoice_no no, p.vendor party, p.inv_date d, p.currency cur, case when to_jsonb(p) ->> 'kind' is null then 'port' else public._kl_cost_part(to_jsonb(p) ->> 'kind') end p, sum(l.amount) amt
      from public.kl_port_invoice_lines l join public.kl_port_invoices p on p.id = l.port_invoice_id join b on b.id = l.booking_id
     where p.tenant_id = p_tenant and p.removed_at is null group by 1, 2, 3, 4, 5, 6, 7),
  rep as (
    select case when e.returned_on_booking_id in (select b.id from b) then e.returned_on_booking_id end bk, e.id, coalesce(e.estimate_ref, e.job_no) no, (a.decided_at at time zone 'Asia/Kolkata')::date d, lc.currency cur, sum(lc.amount) amt
      from public.mnr_estimates e join public.approvals a on a.id = e.approval_id and a.status = 'Approved' join public.mnr_estimate_lines l on l.estimate_id = e.id join public.mnr_estimate_line_costs lc on lc.line_id = l.id
     where e.tenant_id = p_tenant and e.stage <> 'rejected' and (e.returned_on_booking_id in (select b.id from b) or e.returned_on_booking_id is null and p_booking is null) group by 1, 2, 3, 4, 5),
  has as (select bk, p from bill where net is not null union select bk, p from port union select bk, 'agent' from soa where bk is not null and coalesce(agent_due, 0) <> 0),
  typed as (
    select c.booking_id bk, 'slot' p, 'Slot cost, ' || c.box_type || ' x ' || c.boxes lab, c.id, c.currency cur, c.boxes * c.rate amt from public.kl_booking_slot_costs c join b on b.id = c.booking_id
    union all
    select c.booking_id, public._kl_cost_part(c.charge_name), c.charge_name, c.id, coalesce(c.currency, 'INR'), c.amount from public.booking_charges c join b on b.id = c.booking_id
     where (c.type = 'buy' or c.charge_name ilike '%rebate%') and coalesce(c.amount, 0) <> 0 and not exists (select 1 from public.kl_booking_slot_costs s where s.charge_id = c.id)
       and not (public._kl_cost_part(c.charge_name) = 'slot' and exists (select 1 from public.kl_booking_slot_costs s where s.booking_id = c.booking_id))),
  allx as (
    select s.bk, 'income' side, coalesce(ln.p, 'local') part, case coalesce(ln.p, 'local') when 'freight' then 'Freight invoice' when 'detention' then 'Detention invoice' when 'repair' then 'Repair recovered' else 'Local invoice' end lab,
           s.id, s.no, s.doc_kind dk, s.party_id pid, s.party, s.d, s.cur, s.amt * f.r amt, s.net * f.r inr
      from sale s left join lt on lt.id = s.id left join ln on ln.id = lt.id cross join lateral (select case when lt.id is null then 1 else ln.v / lt.v end r) f where s.net <> 0
    union all
    select x.bk, 'income', case when x.kind = 'freight_collect' then 'agent_freight' else 'agent_local' end, case when x.kind = 'freight_collect' then 'Freight the agent collected' else 'Our share of what the agent collected' end,
           x.sid, x.ref, 'Agent SOA', null, coalesce(x.agent, 'Agent'), x.d, x.cur, x.kinetic_due, x.kinetic_due * public._kl_fx_near(p_tenant, x.cur, x.d) from soa x where coalesce(x.kinetic_due, 0) <> 0
    union all
    select x.bk, 'cost', 'agent', case when x.kind = 'commission' then 'Agency commission' else 'Agent''s and port''s share' end, x.sid, x.ref, 'Agent SOA', null, coalesce(x.agent, 'Agent'), x.d, x.cur, x.agent_due, x.agent_due * public._kl_fx_near(p_tenant, x.cur, x.d)
      from soa x where coalesce(x.agent_due, 0) <> 0
    union all
    select x.bk, 'cost', x.p, null, x.id, x.no, 'Vendor invoice', null, x.party, x.d, 'INR', x.net, x.net from bill x where x.net is not null
    union all
    select x.bk, 'cost', x.p, null, x.id, x.no, 'Port invoice', null, x.party, x.d, x.cur, x.amt, x.amt * public._kl_fx_near(p_tenant, x.cur, x.d) from port x
    union all
    select x.bk, 'cost', 'repair', case when x.bk is null then 'Repair, no booking' end, x.id, x.no, 'Repair estimate', null, 'Repair', x.d, x.cur, x.amt, x.amt * public._kl_fx_near(p_tenant, x.cur, x.d) from rep x
     where x.bk is null or not exists (select 1 from has h where h.bk = x.bk and h.p = 'repair')
    union all
    select x.bk, 'cost', x.p, x.lab, x.id, '—', 'Typed', null, 'Typed on the booking', b.dd, x.cur, x.amt, x.amt * public._kl_fx_near(p_tenant, x.cur, b.dd) from typed x join b on b.id = x.bk
     where not exists (select 1 from has h where h.bk = x.bk and h.p = x.p)
    union all
    select null, 'cost', 'empty', 'Empty move ' || m.from_port || ' to ' || m.to_port, m.id, '—', 'Empty move', null, coalesce(nullif(m.carrier, ''), 'Carrier'), z.d, 'INR', z.v, z.v
      from public.kl_empty_moves m cross join lateral (select (m.sailed_at at time zone 'Asia/Kolkata')::date d, (select count(*) from public.kl_empty_move_boxes x where x.move_id = m.id) * m.slot_cost_per_box
             * case when coalesce(m.slot_currency, 'INR') = 'INR' then 1 else coalesce(m.fx_rate, public._kl_fx_near(p_tenant, m.slot_currency, (m.sailed_at at time zone 'Asia/Kolkata')::date)) end v0) y
             cross join lateral (select y.d, case when m.slot_cost_per_box is null then m.local_cost_inr else y.v0 + coalesce(m.local_cost_inr, 0) end v) z
     where p_booking is null and m.tenant_id = p_tenant and m.status <> 'cancelled' and m.sailed_at is not null and (m.slot_cost_per_box is not null or m.local_cost_inr is not null))
  select x.bk, x.side, x.part, coalesce(x.lab, case x.part when 'slot' then 'Slot cost' when 'terminal' then 'Terminal charges' when 'haulage' then 'Haulage' when 'depot' then 'Depot' when 'repair' then 'Repair' when 'port' then 'Port charges' when 'agent' then 'Agent''s share' else 'Other cost' end),
         x.id, x.no, x.dk, x.pid, x.party, x.d, x.cur, x.amt, x.inr from allx x $f$;

-- everything about one booking, or about all of them; what is missing in the words the screens show
create function public._kl_nv_profit_all(p_tenant uuid, p_booking uuid default null)
returns table(booking_id uuid, booking_ref text, month date, income numeric, cost numeric, profit numeric, missing text[], containers integer, terms text, parts jsonb)
language sql stable security definer set search_path to 'public' as $f$
  with m as materialized (select * from public._kl_nv_money(p_tenant, p_booking)),
  b as materialized (
    select x.id, x.booking_ref ref, public._kl_nv_day(x) dd, public._freight_terms(x.freight_terms) t, x.direction dir, not public._kl_we_are_agent_on(p_tenant, x.pol, q.on_) pol_out, not public._kl_we_are_agent_on(p_tenant, x.pod, q.on_) pod_out,
           coalesce(x.final_place_of_discharge, '') ~* '(\micd\M|inland|dry port)' and public.ff_fpod_differs(x.final_place_of_discharge, x.pod) icd, greatest(coalesce(x.container_qty, 0), (select count(*)::int from public.booking_containers c where c.booking_id = x.id and coalesce(c.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking', 'handed_to_import'))) n
      from public.bookings x cross join lateral (select coalesce(x.booking_date, (x.created_at at time zone 'Asia/Kolkata')::date) on_) q
     where x.tenant_id = p_tenant and x.module = 'nvocc' and not coalesce(x.is_test, false) and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and (p_booking is null or x.id = p_booking)),
  s as (select m.booking_id bk, sum(m.inr) filter (where m.side = 'income') inc, sum(m.inr) filter (where m.side = 'cost') cst, array_agg(distinct m.side || ':' || m.part) k, array_agg(distinct m.currency) filter (where m.inr is null) nofx from m where m.booking_id is not null group by 1),
  pt as (select z.bk, jsonb_agg(jsonb_build_object('side', z.side, 'part', z.part, 'label', z.label, 'inr', round(z.v, 2)) order by z.side desc, z.v desc) j from (select m.booking_id bk, m.side, m.part, m.label, sum(m.inr) v from m where m.booking_id is not null group by 1, 2, 3, 4) z group by 1),
  inv as (select i.booking_id bk, bool_or(not coalesce(i.made_in_erp, false) and i.doc_kind = 'Tax Invoice') old, bool_or('freight' = any(q.k)) fr, bool_or('local' = any(q.k)) lo
            from public.invoices i join b on b.id = i.booking_id cross join lateral (select case when i.made_in_erp then public._kl_invoice_kinds(i.id) else '{}'::text[] end k)  q
           where i.tenant_id = p_tenant and i.type = 'AR' and i.doc_kind in ('Proforma', 'Tax Invoice') and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and not coalesce(i.is_test, false)
             and (not i.made_in_erp or coalesce(i.grand_total, i.total_inr, 0) > 0) group by 1),
  st as (select l.booking_id bk, bool_or(l.kind = 'freight_collect' and coalesce(l.kinetic_due, 0) <> 0) fr, bool_or(l.flagged_no_rate and l.kinetic_due is null and l.agent_due is null) open from public.kl_settlement_lines l join b on b.id = l.booking_id where not l.removed group by 1),
  un as (select d.booking_id bk, count(*) n from public.sales_purchase_docs d join b on b.id = d.booking_id where d.removed_at is null and d.confirmed_at is not null and coalesce(public._purchase_zoho_bill(d), public._purchase_read_bill(d)) is null
            and not exists (select 1 from public.kl_port_invoices p where p.doc_id = d.id) group by 1),
  x as (
    select b.*, coalesce(s.inc, 0) inc, coalesce(s.cst, 0) cst, s.bk is not null has, coalesce(s.k, '{}') k, s.nofx, coalesce(inv.old, false) old, coalesce(inv.fr, false) ifr, coalesce(inv.lo, false) ilo, st.bk is not null has_st, coalesce(st.fr, false) sfr, coalesce(st.open, false) sopen, coalesce(un.n, 0) un, pt.j,
           coalesce(b.t = case when b.dir = 'Import' then 'Prepaid' else 'Collect' end and case when b.dir = 'Import' then b.pol_out else b.pod_out end, false) by_agent
      from b left join s on s.bk = b.id left join inv on inv.bk = b.id left join st on st.bk = b.id left join un on un.bk = b.id left join pt on pt.bk = b.id)
  select x.id, x.ref, date_trunc('month', x.dd)::date, round(x.inc, 2), round(x.cst, 2), round(x.inc - x.cst, 2),
         array_remove(array[
           case when x.t is null then 'Freight terms' end,
           case when not x.by_agent and x.t is not null and not x.old and not x.ifr then 'Freight invoice' end,
           case when not x.old and not x.ilo and not (x.pol_out and x.pod_out) then 'Local invoice' end,
           case when (x.pol_out or x.pod_out) and not x.has_st then 'Agent SOA' when x.by_agent and not x.sfr then 'Freight the agent collected' when x.sopen then 'Amounts in the agent SOA' end,
           case when x.sfr and x.ifr then 'Freight is on an invoice and in the agent SOA' end,
           case when not ('cost:slot' = any(x.k)) then 'Slot cost' end,
           case when not (x.pol_out and x.pod_out) and not ('cost:terminal' = any(x.k) or 'cost:port' = any(x.k)) then 'Terminal charges' end,
           case when x.icd and not ('cost:haulage' = any(x.k)) then 'Haulage' end,
           case when x.un > 0 then 'Amount of ' || x.un || case when x.un = 1 then ' vendor invoice' else ' vendor invoices' end end,
           case when x.nofx is not null then 'Exchange rate for ' || array_to_string(x.nofx, ', ') end], null),
         x.n, x.t, coalesce(x.j, '[]'::jsonb)
    from x where p_booking is not null or x.has or x.un > 0
  union all
  select null, z.w, z.mm, round(coalesce(z.i, 0), 2), round(coalesce(z.c, 0), 2), round(coalesce(z.i, 0) - coalesce(z.c, 0), 2), case when z.nofx then array['Exchange rate'] else '{}'::text[] end, 0, null, '[]'::jsonb
    from (select case m.part when 'empty' then 'Empty moves' when 'repair' then 'Repairs, no booking' else 'Agent SOA, no booking' end w, date_trunc('month', m.day)::date mm, sum(m.inr) filter (where m.side = 'income') i, sum(m.inr) filter (where m.side = 'cost') c, bool_or(m.inr is null) nofx
            from m where m.booking_id is null group by 1, 2) z $f$;

create function public._kl_nv_profit(p_tenant uuid, p_from date default null, p_to date default null)
returns table(booking_id uuid, booking_ref text, month date, income numeric, cost numeric, profit numeric, missing text[], containers integer, terms text, parts jsonb)
language sql stable security definer set search_path to 'public' as $f$
  select p.* from public._kl_nv_profit_all(p_tenant, null) p
   where public.kl_tenant(p_tenant) and public.feature_on(p_tenant, 'nv_profit') and (p_from is null or p.month >= date_trunc('month', p_from)::date) and (p_to is null or p.month <= date_trunc('month', p_to)::date)
   order by p.month, p.booking_ref $f$;

create function public.kl_booking_profit(p_booking uuid)
returns table(booking_id uuid, booking_ref text, month date, income numeric, cost numeric, profit numeric, missing text[], containers integer, terms text, parts jsonb)
language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_t is null or not coalesce(public.kl_sees_profit(), false) then raise exception 'Profit is for Admins.' using errcode = 'insufficient_privilege'; end if;
  if not public.kl_tenant(v_t) or not public.feature_on(v_t, 'nv_profit') then return; end if;
  return query select p.booking_id, p.booking_ref, p.month, p.income, p.cost, case when cardinality(p.missing) = 0 then p.profit end, p.missing, p.containers, p.terms, p.parts
    from public._kl_nv_profit_all(v_t, p_booking) p where p.booking_id = p_booking;
end $f$;
comment on function public.kl_booking_profit(uuid) is 'NVOCC: income, cost, profit and what is missing for one booking, for Admins. Profit is empty while something is missing.';

revoke all on function public._kl_fx_near(uuid, text, date), public._kl_nv_day(public.bookings), public._kl_cost_part(text), public._kl_nv_money(uuid, uuid), public._kl_nv_profit_all(uuid, uuid), public._kl_nv_profit(uuid, date, date) from public, anon, authenticated;
revoke all on function public.kl_booking_profit(uuid) from public, anon;
grant execute on function public.kl_booking_profit(uuid) to authenticated, service_role;

insert into public._functions_before (migration, signature, body) values (3640, '(done)', 'select 1');
notify pgrst, 'reload schema';
