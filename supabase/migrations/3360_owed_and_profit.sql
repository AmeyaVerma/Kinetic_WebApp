-- 3360: one definition for what customers owe RKS and for the profit of an RKS booking (F57, F62, F169, F170, F61).
--
-- Until now each screen worked these out by itself: Home left out the invoices that stand only in Zoho, Finance left out the proformas and
-- added what Kinetic and Fedrex owe, and the Finance profit pages read a cost list RKS does not use, so cost was 0 on every booking.
--
--   _rks_owed(company)            every open sales document: tax invoices, proformas (the tax invoice is made only once a proforma is paid),
--                                 older invoices that stand only in Zoho, and what Kinetic and Fedrex owe, which is kept apart.
--   rks_customers_owe(rows)       the same, added up, for Home, Invoicing and the MD's screens.
--   _rks_line_bills(company)      the line invoices of each booking, each counted once.
--   _rks_profit(company)          per booking. Collect: all sales invoices less all line invoices. Prepaid: ocean freight sell less buy, plus
--                                 the other sales less the line invoices. Without GST. What is missing is named, and only a booking with
--                                 nothing missing has a profit.
--   rks_booking_profit(booking)   the same for Admins.
--
-- The underscore functions are for other functions only: nobody signed in may call them. New functions only; nothing is changed here except
-- md_company_report, which now carries both lists so that the Company report shows the same figures.

create function public._rks_sister(p_party text) returns boolean language sql immutable set search_path to 'public' as $$
  select coalesce(trim(p_party) ~* '^(kinetic|rks|fedrex)\M', false) $$;
comment on function public._rks_sister(text) is 'A group company (Kinetic, RKS, Fedrex): never part of what RKS customers owe.';

create function public._rks_owed(p_tenant uuid)
returns table(doc_id text, src text, part text, doc_no text, doc_kind text, party_id uuid, party text, doc_date date, due_date date, currency text, balance numeric, inr numeric, ff_shipment_id uuid, days_late integer)
language sql stable security definer set search_path to 'public' as $$
  with live as (
    select i.id, coalesce(nullif(i.erp_ref, ''), i.invoice_no) no, i.doc_kind, i.party_id, i.party_name, i.invoice_date, i.due_date, coalesce(i.currency, 'INR') currency, i.ff_shipment_id, i.zoho_invoice_id,
           coalesce(i.grand_total, i.total_inr, 0) total, coalesce(i.total_inr, i.grand_total, 0) total_inr,
           i.paid_at is not null or coalesce(i.status, '') = 'Paid' or coalesce(i.zoho_status, '') = 'Paid' paid
      from public.invoices i
     where i.tenant_id = p_tenant and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false)
       and (i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') or i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void'))),
  erp as (
    select l.*, greatest(round(l.total + public._note_adjust(l.id) - coalesce((select sum(r.amount + coalesce(r.tds_amount, 0) + coalesce(r.round_off, 0)) from public.invoice_receipts r where r.invoice_id = l.id and r.voided_at is null), 0), 2), 0) bal
      from live l where not l.paid),
  z as (
    select d.* from public.zoho_books_docs d
     where d.tenant_id = p_tenant and d.kind = 'invoice' and d.removed_at is null and d.status not in ('void', 'draft') and d.balance * coalesce(nullif(d.exchange_rate, 0), 1) >= 1
       and not exists (select 1 from public.invoices i where i.tenant_id = p_tenant and i.deleted_at is null and i.zoho_invoice_id = d.zoho_id)
       -- the same bill standing in both: the same number, or the same amount for the same customer within 15 days
       and not exists (select 1 from live l where upper(regexp_replace(coalesce(l.no, ''), '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(coalesce(d.number, ''), '[^A-Za-z0-9]', '', 'g'))
             or round(l.total_inr) = round(d.balance * coalesce(nullif(d.exchange_rate, 0), 1)) and upper(regexp_replace(split_part(trim(l.party_name), ' ', 1), '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(split_part(trim(d.party_name), ' ', 1), '[^A-Za-z0-9]', '', 'g'))
                and abs(l.invoice_date - d.doc_date) <= 15)),
  a as (
    select e.id::text id, 'erp' src, case when e.doc_kind = 'Proforma' then 'proforma' else 'tax' end part, e.no, e.doc_kind, e.party_id, coalesce(nullif(trim(e.party_name), ''), 'No customer name') party, e.invoice_date, e.due_date, e.currency,
           e.bal, round(e.bal * case when e.total <> 0 then e.total_inr / e.total else 1 end, 2) inr, e.ff_shipment_id
      from erp e where e.bal > 0.005
    union all
    select z.zoho_id, 'zoho', 'zoho', z.number, 'Tax Invoice', null, coalesce(nullif(trim(z.party_name), ''), 'No customer name'), z.doc_date, z.due_date, coalesce(nullif(z.currency, ''), 'INR'),
           z.balance, round(z.balance * coalesce(nullif(z.exchange_rate, 0), 1), 2), case when public._zoho_books_counts(z) then z.ff_shipment_id end
      from z)
  select a.id, a.src, case when public._rks_sister(a.party) then 'group' else a.part end, a.no, a.doc_kind, a.party_id, a.party, a.invoice_date, a.due_date, a.currency, a.bal, a.inr, a.ff_shipment_id,
         greatest((now() at time zone 'Asia/Kolkata')::date - coalesce(a.due_date, a.invoice_date), 0)
    from a order by 14 desc, 12 desc $$;

create function public.rks_customers_owe(p_rows boolean default false) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_all boolean; v jsonb;
begin
  if auth.uid() is null or v_t is null or not public.is_rks_tenant(v_t) then return null; end if;
  -- invoices that stand only in Zoho show to Admins and to people who have the Receivables page, as today; others get the invoices made here
  v_all := public.is_admin() or public.can('fin.receivables.view');
  if not (v_all or public.acc_gate('acc.invoices.view', public.can_read_accounts())) then return null; end if;
  with o as (select x.*, s.ref booking_ref from public._rks_owed(v_t) x left join public.ff_shipments s on s.id = x.ff_shipment_id where v_all or x.src = 'erp'),
  c as (select * from o where o.part <> 'group')
  select jsonb_build_object('inr', coalesce(sum(c.inr), 0), 'n', count(*), 'customers', count(distinct upper(regexp_replace(c.party, '[^A-Za-z0-9]', '', 'g'))),
           'late_inr', coalesce(sum(c.inr) filter (where c.days_late > 0), 0), 'late_n', count(*) filter (where c.days_late > 0),
           'parts', (select jsonb_object_agg(k.part, jsonb_build_object('n', (select count(*) from o where o.part = k.part), 'inr', (select coalesce(sum(o.inr), 0) from o where o.part = k.part)))
                       from unnest(case when v_all then array['tax', 'proforma', 'zoho', 'group'] else array['tax', 'proforma'] end) k(part)))
         || case when p_rows then jsonb_build_object('rows', coalesce((select jsonb_agg(jsonb_build_object('id', o.doc_id, 'src', o.src, 'part', o.part, 'no', o.doc_no, 'kind', o.doc_kind, 'party_id', o.party_id, 'party', o.party, 'date', o.doc_date,
              'due', o.due_date, 'currency', o.currency, 'balance', o.balance, 'inr', o.inr, 'ff', o.ff_shipment_id, 'ref', o.booking_ref, 'days', o.days_late) order by o.days_late desc, o.inr desc) from o), '[]'::jsonb)) else '{}'::jsonb end
    into v from c;
  return v;
end $$;

-- ── line invoices ───────────────────────────────────────────────────────────────────────────────────────────────────────────

-- the Zoho bill an uploaded invoice is, linked or not: its number is the uploaded invoice's number or stands in the file name
create function public._purchase_zoho_bill(d public.sales_purchase_docs) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('id', z.zoho_id, 'no', z.number, 'status', z.status, 'inr', round(z.total * coalesce(z.exchange_rate, 1)), 'bal', round(z.balance * coalesce(z.exchange_rate, 1)), 'net', round(z.sub_total * coalesce(z.exchange_rate, 1), 2), 'txt', z.match_text, 'date', z.doc_date)
    from public.zoho_books_docs z where z.tenant_id = d.tenant_id and z.kind = 'bill' and z.removed_at is null and z.status not in ('void', 'draft')
     and (z.zoho_id = d.zoho_bill_id or length(regexp_replace(coalesce(z.number, ''), '[^A-Za-z0-9]', '', 'g')) >= 8 and strpos(upper(regexp_replace(concat_ws('|', d.vendor_invoice_no, d.file_name), '[^A-Za-z0-9|]', '', 'g')), upper(regexp_replace(z.number, '[^A-Za-z0-9]', '', 'g'))) > 0)
   order by (z.zoho_id = d.zoho_bill_id) desc nulls last limit 1 $$;

-- what the uploaded invoice itself says (3050), used until its Zoho bill is in
create function public._purchase_read_bill(d public.sales_purchase_docs) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('id', d.id, 'no', coalesce(d.vendor_invoice_no, d.file_name), 'status', 'uploaded', 'inr', round(d.inv_total * q.fx), 'bal', greatest(0, round(d.inv_total * q.fx - (select coalesce(sum(b.amount), 0) from public.bank_txn_links b where b.purchase_doc_id = d.id and b.removed_at is null))),
           'net', round(coalesce(d.inv_taxable, d.inv_total - coalesce(d.inv_gst, 0)) * q.fx, 2), 'txt', d.inv_read ->> 'text', 'date', d.inv_date, 'due', d.inv_due)
    from (select case coalesce(d.inv_currency, 'INR') when 'INR' then 1 else (select r.rate_inr from public.fx_rates r where r.tenant_id = d.tenant_id and r.currency = d.inv_currency order by r.rate_date desc limit 1) end fx) q
   where q.fx is not null and d.inv_total > 0 $$;

-- whether two uploads on one booking are the same line invoice. Both numbers known: the same number (a short one only from the same line or vendor).
-- One number known: it stands as a word of its own in the other's file name. Otherwise the same file name with a number in it, and not two different file sizes.
create function public._purchase_same(p_no text, p_file text, p_size bigint, p_vendor text, q_no text, q_file text, q_size bigint, q_vendor text) returns boolean language sql immutable set search_path to 'public' as $$
  select coalesce(case when n.a is not null and n.b is not null then n.a = n.b and (length(n.a) >= 8 or p_vendor is null or q_vendor is null or upper(split_part(trim(p_vendor), ' ', 1)) = upper(split_part(trim(q_vendor), ' ', 1)))
              else (length(coalesce(n.a, n.b)) >= 8 and upper(case when n.a is null then p_file else q_file end) ~ ('(^|[^A-Z0-9])' || regexp_replace(coalesce(n.a, n.b), '(.)', '\1[^A-Z0-9]*', 'g') || '(?![A-Z0-9])'))
                or (n.f = n.g and n.f ~ '\d{6}' and (p_size is null or q_size is null or p_size = q_size)) end, false)
    from (select nullif(upper(regexp_replace(coalesce(p_no, ''), '[^A-Za-z0-9]', '', 'g')), '') a, nullif(upper(regexp_replace(coalesce(q_no, ''), '[^A-Za-z0-9]', '', 'g')), '') b,
                 right(upper(regexp_replace(coalesce(p_file, ''), '[^A-Za-z0-9]', '', 'g')), 60) f, right(upper(regexp_replace(coalesce(q_file, ''), '[^A-Za-z0-9]', '', 'g')), 60) g) n $$;

-- the second copies already on RKS bookings: the copy that is linked, read or older stays, the others are named here. Empty at the other companies
create function public._purchase_copies(p_tenant uuid) returns table(doc_id uuid, same_as uuid) language sql stable security definer set search_path to 'public' as $$
  with d as (
    select p.id, coalesce(p.ff_shipment_id, p.booking_id) bk, p.file_name, p.vendor_invoice_no, p.vendor, (select f.size_bytes from public.ff_doc_files f where f.id = p.source_file_id)::bigint size,
           row_number() over (order by (p.zoho_bill_id is not null or exists (select 1 from public.sales_purchase_links l where l.doc_id = p.id) or exists (select 1 from public.bank_txn_links b where b.purchase_doc_id = p.id and b.removed_at is null)) desc,
                                      (p.inv_total is not null) desc, p.created_at, p.id) rn
      from public.sales_purchase_docs p where public.is_rks_tenant(p_tenant) and p.tenant_id = p_tenant and p.removed_at is null and p.confirmed_at is not null and coalesce(p.ff_shipment_id, p.booking_id) is not null)
  select distinct on (a.id) a.id, b.id from d a join d b on b.bk = a.bk and b.rn < a.rn and public._purchase_same(a.vendor_invoice_no, a.file_name, a.size, a.vendor, b.vendor_invoice_no, b.file_name, b.size, b.vendor)
   order by a.id, b.rn $$;

create function public._rks_line_bills(p_tenant uuid)
returns table(ff_shipment_id uuid, bill_id text, doc_no text, vendor text, day date, net_inr numeric, is_freight boolean, is_both boolean, known boolean)
language sql stable security definer set search_path to 'public' as $$
  with d as (
    select p.ff_shipment_id ff, p.id, p.kind, p.vendor, coalesce(p.vendor_invoice_no, p.file_name) no, (p.created_at at time zone 'Asia/Kolkata')::date at, coalesce(public._purchase_zoho_bill(p), public._purchase_read_bill(p)) b
      from public.sales_purchase_docs p where p.tenant_id = p_tenant and p.ff_shipment_id is not null and p.removed_at is null and p.confirmed_at is not null and p.id not in (select c.doc_id from public._purchase_copies(p_tenant) c)),
  k as (
    select d.ff, coalesce(d.b ->> 'id', d.id::text) id, coalesce(d.b ->> 'no', d.no) no, d.vendor, coalesce((d.b ->> 'date')::date, d.at) dt, (d.b ->> 'net')::numeric net, d.b ->> 'txt' txt, d.kind, d.b is not null known, 1 o from d
    union all
    select z.ff_shipment_id, z.zoho_id, z.number, z.party_name, z.doc_date, round(z.sub_total * coalesce(z.exchange_rate, 1), 2), z.match_text, null, true, 2
      from public.zoho_books_docs z where z.tenant_id = p_tenant and z.kind = 'bill' and public._zoho_books_counts(z)),
  u as (select distinct on (k.ff, k.id) k.*, coalesce(k.txt, '') ~* '(sea|ocean) freight' or k.kind = 'freight' fr, coalesce(k.txt, '') ~* 'terminal handling|local charges|liner charges|delivery order' lo from k order by k.ff, k.id, k.o)
  select u.ff, u.id, u.no, coalesce(nullif(trim(u.vendor), ''), 'Unknown'), u.dt, coalesce(u.net, 0), coalesce(u.fr, false), coalesce(u.fr, false) and u.lo, u.known from u $$;

-- ── sales documents and profit ───────────────────────────────────────────────────────────────────────────────────────────────

create function public._rks_sales_docs(p_tenant uuid)
returns table(ff_shipment_id uuid, invoice_id uuid, doc_no text, doc_kind text, party_id uuid, party text, day date, net_inr numeric, freight_inr numeric)
language sql stable security definer set search_path to 'public' as $$
  select i.ff_shipment_id, i.id, coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.proforma_no, ''), '—'), i.doc_kind, i.party_id, coalesce(nullif(trim(i.party_name), ''), 'Unknown'), i.invoice_date,
         g.s * coalesce(round(i.total_inr * i.subtotal / nullif(coalesce(i.grand_total, i.total_inr), 0), 2), 0),
         g.s * coalesce((select sum(l.inr_amount) from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* '(ocean|sea) freight'), 0)
    from public.invoices i cross join lateral (select case when i.doc_kind = 'Credit Note' then -1 else 1 end s) g
   where i.tenant_id = p_tenant and i.type = 'AR' and i.ff_shipment_id is not null and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void')
     and (i.doc_kind = 'Proforma' or i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Draft' or i.doc_kind = 'Credit Note' and i.locked_at is not null) $$;

-- a container type without the marks people and programs write differently: 20GP, 20'GP and 20GP' are one type
create function public._box_key(p_type text) returns text language sql immutable set search_path to 'public' as $$ select upper(regexp_replace(coalesce(p_type, ''), '[^A-Za-z0-9]', '', 'g')) $$;

-- ocean freight of a booking in rupees from its rates per container: one rate for every box, or each type's own; null when one is not entered
create function public._rks_rate_inr(p_ff uuid, p_n integer, p_fx numeric, p_which text) returns numeric language sql stable security definer set search_path to 'public' as $$
  with r as (select public._box_key(a.container_type) k, x.v, case when coalesce(a.currency, 'USD') = 'INR' then x.v else x.v * p_fx end inr
               from public.ff_agent_rates a cross join lateral (select nullif(case p_which when 'sell' then a.sell_rate when 'buy' then a.buy_rate else coalesce(nullif(a.line_paid_rate, 0), a.buy_rate) end, 0) v) x
              where a.ff_shipment_id = p_ff and x.v is not null),
  c as (select public._box_key(c.size_type) k from public.ff_containers c where c.ff_shipment_id = p_ff)
  select case when (select count(*) from r) = 0 or exists (select 1 from r where r.inr is null) then null
              when (select count(*) from r) = 1 then (select r.inr from r) * p_n
              when (select count(*) from c) <> p_n or exists (select 1 from c where c.k not in (select r.k from r)) then null
              else (select sum((select min(r.inr) from r where r.k = c.k)) from c) end $$;

create function public._rks_profit(p_tenant uuid)
returns table(booking_id uuid, ref text, terms text, containers integer, sales_inr numeric, proforma_inr numeric, freight_sales_inr numeric, cost_inr numeric, freight_margin_inr numeric, profit_inr numeric, missing text[], complete boolean, line_freight_inr numeric, line_freight_should_inr numeric)
language sql stable security definer set search_path to 'public' as $$
  with fx as (select (select r.rate_inr from public.fx_rates r where r.tenant_id = p_tenant and r.currency = 'USD' order by r.rate_date desc limit 1) v),
  s as (select d.ff_shipment_id ff, sum(d.net_inr) net, sum(d.freight_inr) fr, coalesce(sum(d.net_inr) filter (where d.doc_kind = 'Proforma'), 0) pf from public._rks_sales_docs(p_tenant) d group by 1),
  c as (select b.ff_shipment_id ff, coalesce(sum(b.net_inr), 0) net, count(*) filter (where b.known) n, count(*) filter (where not b.known) unread, bool_or(b.is_freight and b.known) fr, bool_or(b.known and (not b.is_freight or b.is_both)) lo,
               coalesce(sum(b.net_inr) filter (where b.is_freight and not b.is_both), 0) line_fr from public._rks_line_bills(p_tenant) b group by 1),
  b as (
    select f.id, f.ref, case when f.mbl_freight_terms ~* '^collect' then 'Collect' when f.mbl_freight_terms ~* '^prepaid' then 'Prepaid' end terms,
           greatest(coalesce(nullif(substring(f.number_of_containers from '^\s*(\d+)'), '')::int, 0), (select count(*)::int from public.ff_containers k where k.ff_shipment_id = f.id)) n, s.ff is not null has_s, s.net, s.fr, s.pf, c.net cost, coalesce(c.n, 0) bills, coalesce(c.unread, 0) unread, coalesce(c.fr, false) has_fr, coalesce(c.lo, false) has_lo, coalesce(c.line_fr, 0) line_fr
      from public.ff_shipments f left join s on s.ff = f.id left join c on c.ff = f.id
     where f.tenant_id = p_tenant and f.deleted_at is null and f.parent_id is null and not coalesce(f.is_test, false) and coalesce(f.workflow_status, '') <> 'Cancelled' and f.booking_type in ('Import', 'Export') and (s.ff is not null or c.n > 0)),
  m as (
    select b.*, case when b.terms = 'Prepaid' then public._rks_rate_inr(b.id, b.n, (select v from fx), 'sell') - public._rks_rate_inr(b.id, b.n, (select v from fx), 'buy') end margin,
           case when b.terms = 'Collect' then public._rks_rate_inr(b.id, b.n, (select v from fx), 'line') end should from b),
  x as (
    select m.*, array_remove(array[case when m.terms is null then 'MBL freight terms' end, case when m.unread > 0 then 'Amount of ' || m.unread || ' line invoice' || case when m.unread > 1 then 's' else '' end end, case when not m.has_s then 'Sales invoice' end,
             case when m.terms = 'Prepaid' and m.margin is null then 'Buy and sell' end, case when m.terms is distinct from 'Prepaid' and not m.has_fr then 'Line freight invoice' end,
             case when case when m.terms = 'Prepaid' then m.bills = 0 else not m.has_lo end then 'Line local invoice' end], null) miss from m)
  select x.id, x.ref, x.terms, x.n, coalesce(x.net, 0), coalesce(x.pf, 0), coalesce(x.fr, 0), coalesce(x.cost, 0), round(x.margin, 2),
         round(case when x.terms = 'Prepaid' then coalesce(x.margin, 0) + coalesce(x.net, 0) - coalesce(x.fr, 0) - coalesce(x.cost, 0) else coalesce(x.net, 0) - coalesce(x.cost, 0) end, 2), x.miss, cardinality(x.miss) = 0, x.line_fr, round(x.should, 2)
    from x $$;

create function public.rks_booking_profit(p_booking uuid default null)
returns table(booking_id uuid, ref text, terms text, containers integer, sales_inr numeric, proforma_inr numeric, freight_sales_inr numeric, cost_inr numeric, freight_margin_inr numeric, profit_inr numeric, missing text[], complete boolean, line_freight_inr numeric, line_freight_should_inr numeric)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.is_admin() or not public.is_rks_tenant(public.auth_tenant_id()) then raise exception 'Profit is for Admins.' using errcode = 'insufficient_privilege'; end if;
  return query select x.booking_id, x.ref, x.terms, x.containers, x.sales_inr, x.proforma_inr, x.freight_sales_inr, x.cost_inr, x.freight_margin_inr, case when x.complete then x.profit_inr end, x.missing, x.complete, x.line_freight_inr, x.line_freight_should_inr
    from public._rks_profit(public.auth_tenant_id()) x where p_booking is null or x.booking_id = p_booking order by x.ref desc;
end $$;

do $$ declare f text; begin
  foreach f in array array['_rks_sister(text)', '_rks_owed(uuid)', '_purchase_zoho_bill(public.sales_purchase_docs)', '_purchase_read_bill(public.sales_purchase_docs)', '_purchase_same(text,text,bigint,text,text,text,bigint,text)', '_purchase_copies(uuid)', '_rks_line_bills(uuid)', '_rks_sales_docs(uuid)', '_box_key(text)', '_rks_rate_inr(uuid,integer,numeric,text)', '_rks_profit(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; execute 'grant execute on function public.' || f || ' to service_role';
  end loop;
  foreach f in array array['rks_customers_owe(boolean)', 'rks_booking_profit(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated, service_role';
  end loop;
end $$;

-- ── the Company report carries both ──────────────────────────────────────────────────────────────────────────────────────────
do $mig$
declare v text := pg_get_functiondef('public.md_company_report()'::regprocedure); v_a int; v_b int; v_new text;
begin
  v_a := strpos(v, $o$       -- the Zoho bill it is, linked or not$o$); v_b := strpos(v, $o$     from public.sales_purchase_docs d where d.tenant_id = v_t and d.removed_at is null and d.confirmed_at is not null)$o$);
  if v_a = 0 or v_b < v_a or strpos(v, 'zv_owed') > 0 then raise exception '3360: md_company_report is not as expected'; end if;
  v_new := left(v, v_a - 1) || $n$       'zb', public._purchase_zoho_bill(d), 'rd', public._purchase_read_bill(d)))
     from public.sales_purchase_docs d where d.tenant_id = v_t and d.removed_at is null and d.confirmed_at is not null and d.id not in (select c.doc_id from public._purchase_copies(v_t) c))$n$
     || substr(v, v_b + length($o$     from public.sales_purchase_docs d where d.tenant_id = v_t and d.removed_at is null and d.confirmed_at is not null)$o$));
  if (length(v_new) - length(replace(v_new, $o$'[]'::jsonb))
  into v_out;$o$, ''))) = 0 then raise exception '3360: end of md_company_report is not as expected'; end if;
  v_new := replace(v_new, $o$'[]'::jsonb))
  into v_out;$o$, $n$'[]'::jsonb),
   -- 3360: what customers owe and the profit per booking, worked out in one place for every screen
   'owed', case when public.is_rks_tenant(v_t) then coalesce((select jsonb_agg(jsonb_build_object('id', o.doc_id, 'where', o.src, 'part', o.part, 'no', o.doc_no, 'kind', o.doc_kind, 'party', o.party, 'date', o.doc_date, 'due', o.due_date, 'inr', round(o.inr), 'ff', o.ff_shipment_id)) from public._rks_owed(v_t) o), '[]'::jsonb) end,
   'profit', case when public.is_rks_tenant(v_t) then coalesce((select jsonb_agg(jsonb_build_object('ff', p.booking_id, 'terms', p.terms, 'sales', p.sales_inr, 'cost', p.cost_inr, 'margin', p.freight_margin_inr, 'profit', p.profit_inr, 'missing', to_jsonb(p.missing), 'line_fr', p.line_freight_inr, 'should', p.line_freight_should_inr)) from public._rks_profit(v_t) p), '[]'::jsonb) end)
  into v_out;$n$);
  execute v_new;
end $mig$;
