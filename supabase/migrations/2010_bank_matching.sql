-- 2010 · Match bank lines to bookings, invoices and bills (19 Dec, Ameya: "add option to match a money out transaction and money in
-- transaction to bookings too, also invoices can self match with the amount themselves as suggestions and user will approve. Also keep an
-- option in paid to select from the incoming transactions to choose the payment when pressing payment paid").
--
-- What this adds. Nothing is written to Zoho; the Zoho bank feed (1890) stays read only. Kinetic is not touched.
--   1. bank_txn_links: one row per use of a bank line (zoho_bank_txns). One line can be split across several invoices, bookings or bills;
--      the parts can never add up to more than the line (checked under a lock). A link is never deleted, only marked removed.
--        kind receipt  money in paid an invoice: the ERP payment (invoice_receipts) is recorded through record_receipt, exactly as Paid does,
--                      so the tax invoice gate, Outstanding and the invoice's balance move with it. The UTR is the bank line's reference.
--        kind booking  money in or out tied to a booking with no invoice or bill (an advance, a payment with no bill yet).
--        kind bill     money out paid a vendor bill: an ERP bill (vendor_bills) or a Zoho bill (zoho_books_docs), on its booking if it has one.
--   2. Profit is NOT changed. Booking profit already counts the invoices and the bills (ERP bills, and Zoho bills matched by Order Number,
--      1960). A bank line is the payment of those, so counting it as well would count the same cost twice. Links only show what was paid.
--   3. Suggestions are worked out when asked and never applied on their own: open invoices whose balance equals the money in (or equals it
--      less 2% TDS on the taxable amount), whose number or booking no. / HBL is in the bank text, or whose customer name is in it; for money
--      out, bills whose amount (or amount less TDS) equals it, whose number is in the bank text, or whose vendor is the payee. Each has a score
--      and High / Medium / Low.
--   4. Unlinking reverses cleanly: a receipt link voids its ERP payment (void_receipt, Admin only, as today); voiding the payment anywhere
--      else (Paid sidebar, invoice delete) frees the bank line; a payment that is put back (invoice restore) takes its bank line back if the
--      line still has room.
--   5. The tax invoice gate: a payment matched to a live bank line needs no payment advice file (Ameya 19 Dec); _rks_pay_missing.
--   6. Who: only people who can see bank lines match them (an Admin, or the box fin.bank.view, as for the staff Bank screen, SQL 1980). Recording a payment
--      still needs the receipts box (record_receipt checks it). Bank balances are not read or returned here. Sell, rebate and GP are not read.
-- Undo: 2010_undo.sql.

begin;

-- 1. the links --------------------------------------------------------------------------------------------------------------------
create table if not exists public.bank_txn_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  txn_id text not null,
  direction text not null check (direction in ('in', 'out')),
  kind text not null check (kind in ('receipt', 'booking', 'bill')),
  amount numeric not null check (amount > 0),
  booking_id uuid references public.ff_shipments(id) on delete set null,
  invoice_id uuid references public.invoices(id) on delete set null,
  receipt_id uuid references public.invoice_receipts(id) on delete set null,
  bill_source text check (bill_source in ('erp', 'zoho')),
  bill_ref text,                       -- vendor_bills.id, or zoho_books_docs.zoho_id
  doc_no text,                         -- the invoice or bill number when linked, for the screens
  party text,
  note text,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_name text,
  remove_reason text,
  foreign key (tenant_id, txn_id) references public.zoho_bank_txns(tenant_id, txn_id),
  check (kind <> 'receipt' or (direction = 'in' and invoice_id is not null)),
  check (kind <> 'bill' or (direction = 'out' and bill_source is not null and bill_ref is not null)),
  check (kind <> 'booking' or booking_id is not null)
);
create index if not exists bank_txn_links_txn on public.bank_txn_links (tenant_id, txn_id) where removed_at is null;
create index if not exists bank_txn_links_booking on public.bank_txn_links (booking_id) where removed_at is null;
create index if not exists bank_txn_links_invoice on public.bank_txn_links (invoice_id) where removed_at is null;
create unique index if not exists bank_txn_links_receipt on public.bank_txn_links (receipt_id) where removed_at is null and receipt_id is not null;
alter table public.bank_txn_links enable row level security;
revoke all on public.bank_txn_links from anon, authenticated;
grant select on public.bank_txn_links to authenticated;
grant select, insert, update, delete on public.bank_txn_links to service_role;

-- 2. helpers ----------------------------------------------------------------------------------------------------------------------
-- Who may see and match bank lines: an Admin, or whoever has fin.bank.view (the staff Bank box, SQL 1980). Never a customer or agent.
create or replace function public.bank_match_can() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.uid() is not null and public.auth_role() not in ('customer', 'agent')
                  and (public.is_admin() or public.can('fin.bank.view')), false)
$$;
revoke all on function public.bank_match_can() from public, anon;
grant execute on function public.bank_match_can() to authenticated;

drop policy if exists "bank txn links read" on public.bank_txn_links;
create policy "bank txn links read" on public.bank_txn_links for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.bank_match_can()));

-- What is still free on a bank line.
create or replace function public._bank_txn_left(p_tenant uuid, p_txn text) returns numeric
language sql stable security definer set search_path = public as $$
  select round(t.amount - coalesce((select sum(l.amount) from public.bank_txn_links l
                                     where l.tenant_id = t.tenant_id and l.txn_id = t.txn_id and l.removed_at is null), 0), 2)
    from public.zoho_bank_txns t where t.tenant_id = p_tenant and t.txn_id = p_txn
$$;
revoke all on function public._bank_txn_left(uuid, text) from public, anon, authenticated;

-- Letters and digits only, upper case: "RKS/26-27/058" and "RKS2627058" compare the same.
create or replace function public._bank_norm(p text) returns text
language sql immutable set search_path = public as $$ select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) $$;
revoke all on function public._bank_norm(text) from public, anon, authenticated;

-- The first telling word of a company name (4+ letters, not a word every company has), to look for in the bank text.
create or replace function public._bank_name_key(p text) returns text
language sql immutable set search_path = public as $$
  select x.w from regexp_split_to_table(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z ]', ' ', 'g')), '\s+') with ordinality as x(w, n)
   where length(x.w) >= 4 and x.w not in ('THE', 'SHRI', 'MESSRS', 'INDIA', 'INDIAN', 'PRIVATE', 'LIMITED', 'COMPANY', 'CORPORATION', 'INTERNATIONAL',
         'GLOBAL', 'LOGISTICS', 'SHIPPING', 'TRADING', 'TRADERS', 'ENTERPRISES', 'EXPORTS', 'IMPORTS', 'EXPORT', 'IMPORT', 'INDUSTRIES', 'AGENCY',
         'AGENCIES', 'SERVICES', 'SOLUTIONS', 'GROUP', 'FREIGHT', 'CARGO', 'LINES', 'NEFT', 'RTGS', 'IMPS', 'TRANSFER')
   order by x.n limit 1
$$;
revoke all on function public._bank_name_key(text) from public, anon, authenticated;

create or replace function public._bank_confidence(p_score int) returns text
language sql immutable as $$ select case when p_score >= 85 then 'High' when p_score >= 60 then 'Medium' else 'Low' end $$;
revoke all on function public._bank_confidence(int) from public, anon, authenticated;

-- 3. suggestions ------------------------------------------------------------------------------------------------------------------
-- Scores bank lines against open invoices (money in) and bills (money out). p_txns: only these lines (null = lines of the last p_days days
-- that still have something free). p_invoice: only this invoice (the Paid picker). p_min: lowest score returned.
create or replace function public._bank_suggest(p_tenant uuid, p_txns text[], p_invoice uuid, p_days int, p_min int)
returns table (txn_id text, kind text, invoice_id uuid, bill_source text, bill_ref text, doc_no text, party text, booking_id uuid, booking_ref text,
               open_amount numeric, amount numeric, score int, reasons text)
language sql stable security definer set search_path = public as $$
  with t as (
    select x.txn_id, x.direction, x.date, coalesce(nullif(x.currency, ''), 'INR') as cur, public._bank_txn_left(x.tenant_id, x.txn_id) as free,
           public._bank_norm(x.description || ' ' || x.payee || ' ' || x.reference) as blob,
           ' ' || upper(regexp_replace(x.payee || ' ' || x.description, '[^A-Za-z]', ' ', 'g')) || ' ' as words
      from public.zoho_bank_txns x
     where x.tenant_id = p_tenant and x.removed_at is null
       and (case when p_txns is null then x.date >= current_date - greatest(coalesce(p_days, 120), 1) else x.txn_id = any (p_txns) end)
  ), tl as (select * from t where free > 0.005),
  inv as (
    select i.id, coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.proforma_no, ''), nullif(i.zoho_invoice_number, ''), '—') as doc_no,
           array_remove(array[public._bank_norm(i.erp_ref), public._bank_norm(i.invoice_no), public._bank_norm(i.proforma_no), public._bank_norm(i.zoho_invoice_number)], '') as nos,
           coalesce(nullif(trim(i.party_name), ''), 'Unknown') as party, i.ff_shipment_id, s.ref as bref,
           public._bank_norm(s.ref) as bref_n, public._bank_norm(s.hbl_no) as hbl_n,
           public._invoice_balance(i.id) as bal, round(coalesce(i.subtotal, 0) * 0.02, 2) as tds2, i.invoice_date, coalesce(nullif(i.currency, ''), 'INR') as cur,
           public._bank_name_key(i.party_name) as pkey
      from public.invoices i left join public.ff_shipments s on s.id = i.ff_shipment_id
     where i.tenant_id = p_tenant and i.type = 'AR' and (p_invoice is null or i.id = p_invoice)
       and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void')
       and ((i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Draft') or (i.doc_kind = 'Proforma' and coalesce(i.made_in_erp, false)))
  ), inv_open as (select * from inv where bal > 0.005),
  inv_scored as (
    select tl.txn_id, 'invoice'::text as kind, v.id as invoice_id, null::text as bill_source, null::text as bill_ref, v.doc_no, v.party, v.ff_shipment_id as booking_id,
           v.bref as booking_ref, v.bal as open_amount, round(least(tl.free, v.bal), 2) as amount,
           (case when abs(v.bal - tl.free) <= 1 then 50 when v.tds2 > 0 and abs(v.bal - v.tds2 - tl.free) <= 1 then 45 else 0 end
            + case when exists (select 1 from unnest(v.nos) n where length(n) >= 5 and position(n in tl.blob) > 0) then 40
                   when (length(v.bref_n) >= 6 and position(v.bref_n in tl.blob) > 0) or (length(v.hbl_n) >= 6 and position(v.hbl_n in tl.blob) > 0) then 40 else 0 end
            + case when v.pkey is not null and position(' ' || v.pkey || ' ' in tl.words) > 0 then 15 else 0 end
            + case when v.invoice_date is null then 0 when tl.date < v.invoice_date - 45 then -20 when tl.date <= v.invoice_date + 150 then 5 else 0 end)::int as score,
           concat_ws('; ',
             case when abs(v.bal - tl.free) <= 1 then 'amount equals the balance' when v.tds2 > 0 and abs(v.bal - v.tds2 - tl.free) <= 1 then 'amount equals the balance less 2% TDS' end,
             case when exists (select 1 from unnest(v.nos) n where length(n) >= 5 and position(n in tl.blob) > 0) then 'invoice number in the bank text'
                  when (length(v.bref_n) >= 6 and position(v.bref_n in tl.blob) > 0) or (length(v.hbl_n) >= 6 and position(v.hbl_n in tl.blob) > 0) then 'booking no. or HBL in the bank text' end,
             case when v.pkey is not null and position(' ' || v.pkey || ' ' in tl.words) > 0 then 'customer name in the bank text' end,
             case when v.invoice_date is not null and tl.date < v.invoice_date - 45 then 'bank date well before the invoice' end) as reasons
      from tl join inv_open v on tl.direction = 'in' and tl.cur = v.cur
     where not exists (select 1 from public.bank_txn_links l where l.tenant_id = p_tenant and l.txn_id = tl.txn_id and l.invoice_id = v.id and l.removed_at is null)
  ),
  bills as (
    select 'zoho'::text as src, z.zoho_id as ref, coalesce(nullif(z.number, ''), z.zoho_id) as doc_no, coalesce(nullif(trim(z.party_name), ''), 'Unknown') as party,
           z.ff_shipment_id, round(case when coalesce(nullif(z.currency, ''), 'INR') = 'INR' then z.total else z.total * coalesce(nullif(z.exchange_rate, 0), 1) end, 2) as total,
           round(coalesce(z.sub_total, 0) * case when coalesce(nullif(z.currency, ''), 'INR') = 'INR' then 1 else coalesce(nullif(z.exchange_rate, 0), 1) end, 2) as taxable,
           null::numeric as tds, z.doc_date, public._bank_norm(z.number) as no_n, public._bank_name_key(z.party_name) as pkey
      from public.zoho_books_docs z
     where z.tenant_id = p_tenant and z.kind = 'bill' and z.removed_at is null and z.status not in ('void', 'draft') and coalesce(z.match_on, '') <> 'ERP'
       and p_invoice is null
    union all
    select 'erp', v.id::text, coalesce(nullif(v.vendor_invoice_no, ''), nullif(v.bill_no, ''), '—'), coalesce(nullif(trim(v.vendor_name), ''), 'Unknown'),
           v.ff_shipment_id, round(coalesce(v.amount_inr, v.amount), 2), null::numeric, v.tds_amount, v.bill_date,
           public._bank_norm(coalesce(nullif(v.vendor_invoice_no, ''), v.bill_no)), public._bank_name_key(v.vendor_name)
      from public.vendor_bills v
     where v.tenant_id = p_tenant and coalesce(v.status, '') <> 'Rejected' and p_invoice is null
  ), bills_open as (
    select b.*, round(b.total - coalesce((select sum(l.amount) from public.bank_txn_links l where l.tenant_id = p_tenant and l.kind = 'bill'
                                           and l.bill_source = b.src and l.bill_ref = b.ref and l.removed_at is null), 0), 2) as open
      from bills b
  ), bill_scored as (
    select tl.txn_id, 'bill'::text, null::uuid, b.src, b.ref, b.doc_no, b.party, b.ff_shipment_id, s.ref, b.open, round(least(tl.free, b.open), 2),
           (case when abs(b.open - tl.free) <= 1 then 50
                 when coalesce(b.tds, 0) > 0 and abs(b.open - b.tds - tl.free) <= 1 then 45
                 when b.taxable > 0 and (abs(b.open - round(b.taxable * 0.02, 2) - tl.free) <= 1 or abs(b.open - round(b.taxable * 0.01, 2) - tl.free) <= 1) then 45 else 0 end
            + case when length(b.no_n) >= 5 and position(b.no_n in tl.blob) > 0 then 40 else 0 end
            + case when b.pkey is not null and position(' ' || b.pkey || ' ' in tl.words) > 0 then 15 else 0 end
            + case when b.doc_date is null then 0 when tl.date < b.doc_date - 60 then -20 when tl.date <= b.doc_date + 150 then 5 else 0 end)::int,
           concat_ws('; ',
             case when abs(b.open - tl.free) <= 1 then 'amount equals the bill'
                  when coalesce(b.tds, 0) > 0 and abs(b.open - b.tds - tl.free) <= 1 then 'amount equals the bill less TDS'
                  when b.taxable > 0 and (abs(b.open - round(b.taxable * 0.02, 2) - tl.free) <= 1 or abs(b.open - round(b.taxable * 0.01, 2) - tl.free) <= 1) then 'amount equals the bill less TDS' end,
             case when length(b.no_n) >= 5 and position(b.no_n in tl.blob) > 0 then 'bill number in the bank text' end,
             case when b.pkey is not null and position(' ' || b.pkey || ' ' in tl.words) > 0 then 'vendor name in the bank text' end,
             case when b.doc_date is not null and tl.date < b.doc_date - 60 then 'bank date well before the bill' end)
      from tl join bills_open b on tl.direction = 'out' and tl.cur = 'INR' and b.open > 0.5
      left join public.ff_shipments s on s.id = b.ff_shipment_id
  )
  select * from (select * from inv_scored union all select * from bill_scored) x where x.score >= coalesce(p_min, 45)
$$;
revoke all on function public._bank_suggest(uuid, text[], uuid, int, int) from public, anon, authenticated;

-- 4. what the Bank screen shows next to each line -----------------------------------------------------------------------------------
-- For the lines dated from p_from: what is still free, the links, and the three best suggestions (lines with something free only).
create or replace function public.bank_match_state(p_from date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); v_from date := greatest(coalesce(p_from, current_date - 90), current_date - 400);
begin
  if not public.bank_match_can() then raise exception 'Only people who can see the bank lines can match them.' using errcode = 'insufficient_privilege'; end if;
  return coalesce((
    with lines as (
      select x.txn_id, x.amount, public._bank_txn_left(x.tenant_id, x.txn_id) as free
        from public.zoho_bank_txns x where x.tenant_id = v_t and x.removed_at is null and x.date >= v_from
    ), sug as (
      select s.*, row_number() over (partition by s.txn_id order by s.score desc, abs(s.open_amount - s.amount), s.doc_no) as rn
        from public._bank_suggest(v_t, null, null, current_date - v_from, 45) s
    )
    select jsonb_object_agg(l.txn_id, jsonb_build_object(
      'left', l.free,
      'links', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'amount', k.amount, 'booking_id', k.booking_id, 'booking_ref', s.ref,
                  'invoice_id', k.invoice_id, 'receipt_id', k.receipt_id, 'bill_source', k.bill_source, 'bill_ref', k.bill_ref, 'doc_no', k.doc_no, 'party', k.party,
                  'note', k.note, 'by', k.created_by_name, 'at', k.created_at) order by k.created_at)
                from public.bank_txn_links k left join public.ff_shipments s on s.id = k.booking_id
               where k.tenant_id = v_t and k.txn_id = l.txn_id and k.removed_at is null), '[]'::jsonb),
      'suggestions', coalesce((select jsonb_agg(jsonb_build_object('kind', g.kind, 'invoice_id', g.invoice_id, 'bill_source', g.bill_source, 'bill_ref', g.bill_ref,
                  'doc_no', g.doc_no, 'party', g.party, 'booking_id', g.booking_id, 'booking_ref', g.booking_ref, 'open', g.open_amount, 'amount', g.amount,
                  'score', g.score, 'confidence', public._bank_confidence(g.score), 'reasons', g.reasons) order by g.rn)
                from sug g where g.txn_id = l.txn_id and g.rn <= 3), '[]'::jsonb)))
      from lines l
     where l.free < l.amount - 0.005 or exists (select 1 from sug g where g.txn_id = l.txn_id)
  ), '{}'::jsonb);
end $$;
revoke all on function public.bank_match_state(date) from public, anon;
grant execute on function public.bank_match_state(date) to authenticated;

-- The Paid picker: incoming bank lines with something free (last 180 days), best for this invoice first. allowed = false for people
-- who cannot see bank lines (the picker then shows nothing and the hand tick stays).
create or replace function public.bank_lines_for_invoice(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); v_cur text;
begin
  if not public.bank_match_can() then return jsonb_build_object('allowed', false, 'lines', '[]'::jsonb); end if;
  select coalesce(nullif(currency, ''), 'INR') into v_cur from public.invoices where id = p_invoice and tenant_id = v_t;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  return jsonb_build_object('allowed', true, 'lines', coalesce((
    select jsonb_agg(jsonb_build_object('txn_id', x.txn_id, 'date', x.date, 'amount', x.amount, 'left', x.free, 'payee', x.payee, 'description', x.description,
             'reference', x.reference, 'score', coalesce(s.score, 0), 'confidence', case when coalesce(s.score, 0) >= 45 then public._bank_confidence(s.score) end,
             'reasons', s.reasons) order by coalesce(s.score, 0) desc, x.date desc)
      from (select t.*, public._bank_txn_left(t.tenant_id, t.txn_id) as free from public.zoho_bank_txns t
             where t.tenant_id = v_t and t.removed_at is null and t.direction = 'in' and coalesce(nullif(t.currency, ''), 'INR') = v_cur
               and t.date >= current_date - 180) x
      left join lateral (select g.score, g.reasons from public._bank_suggest(v_t, array[x.txn_id], p_invoice, 180, -100) g order by g.score desc limit 1) s on true
     where x.free > 0.005), '[]'::jsonb));
end $$;
revoke all on function public.bank_lines_for_invoice(uuid) from public, anon;
grant execute on function public.bank_lines_for_invoice(uuid) to authenticated;

-- 5. matching --------------------------------------------------------------------------------------------------------------------
-- Locks the bank line and checks there is room for p_amount. Returns the line.
create or replace function public._bank_take(p_txn text, p_amount numeric) returns public.zoho_bank_txns
language plpgsql security definer set search_path = public as $$
declare t public.zoho_bank_txns; v_free numeric;
begin
  if not public.bank_match_can() then raise exception 'Only people who can see the bank lines can match them.' using errcode = 'insufficient_privilege'; end if;
  select * into t from public.zoho_bank_txns where tenant_id = public.auth_tenant_id() and txn_id = p_txn and removed_at is null for update;
  if not found then raise exception 'That bank line is not in the feed (or Zoho removed it).' using errcode = 'no_data_found'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter an amount above zero.' using errcode = 'restrict_violation'; end if;
  v_free := public._bank_txn_left(t.tenant_id, t.txn_id);
  if p_amount > v_free + 0.005 then
    raise exception 'Only % of this bank line is left to match.', to_char(greatest(v_free, 0), 'FM99999999990.00') using errcode = 'restrict_violation';
  end if;
  return t;
end $$;
revoke all on function public._bank_take(text, numeric) from public, anon, authenticated;

-- Money in paid an invoice: records the ERP payment with record_receipt (its own checks and the receipts box apply) and links it.
-- From the Bank screen (p_reference null: the bank line's reference is the UTR) and from Paid (the sidebar's UTR, TDS, date and any advice).
-- A payment matched to a bank line needs no payment advice file for the tax invoice gate (section 9).
create or replace function public.bank_record_receipt(p_txn text, p_invoice uuid, p_amount numeric, p_on date, p_mode text, p_reference text,
  p_tds numeric, p_proof_path text, p_proof_name text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.zoho_bank_txns; i public.invoices; v_on date; v_ref text; v_note text; r jsonb; v_me text; v_id uuid;
begin
  t := public._bank_take(p_txn, p_amount);
  if t.direction <> 'in' then raise exception 'Only money in can pay an invoice.' using errcode = 'restrict_violation'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = t.tenant_id and deleted_at is null;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(nullif(i.currency, ''), 'INR') <> coalesce(nullif(t.currency, ''), 'INR') then
    raise exception 'The bank line is in % and the invoice is in %.', coalesce(nullif(t.currency, ''), 'INR'), coalesce(nullif(i.currency, ''), 'INR') using errcode = 'restrict_violation';
  end if;
  v_on := coalesce(p_on, t.date);
  -- a Tax Invoice cannot take a payment dated before it (record_receipt); the bank date goes in the note instead
  if i.doc_kind <> 'Proforma' and i.invoice_date is not null and v_on < i.invoice_date then v_on := i.invoice_date; end if;
  v_ref := left(coalesce(nullif(trim(p_reference), ''), nullif(trim(t.reference), ''), 'BANK-' || t.txn_id), 60);
  v_note := coalesce(nullif(trim(p_note), ''), 'Matched to the bank line of ' || to_char(t.date, 'DD Mon YYYY') || ' for ' || to_char(t.amount, 'FM99999999990.00') || '.');
  if v_on <> t.date and position('bank line' in v_note) = 0 then v_note := v_note || ' Bank date ' || to_char(t.date, 'DD Mon YYYY') || '.'; end if;
  r := public.record_receipt(i.id, v_on, p_amount, coalesce(nullif(p_mode, ''), 'Bank transfer'), v_ref, coalesce(p_tds, 0), '', p_proof_path, p_proof_name, left(v_note, 200));
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.bank_txn_links (tenant_id, txn_id, direction, kind, amount, booking_id, invoice_id, receipt_id, doc_no, party, created_by_name)
  values (t.tenant_id, t.txn_id, 'in', 'receipt', p_amount, i.ff_shipment_id, i.id, (r ->> 'receipt')::uuid,
          coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.proforma_no, ''), nullif(i.zoho_invoice_number, '')), nullif(trim(i.party_name), ''), coalesce(v_me, 'Finance'))
  returning id into v_id;
  return r || jsonb_build_object('link', v_id, 'left', public._bank_txn_left(t.tenant_id, t.txn_id));
end $$;
revoke all on function public.bank_record_receipt(text, uuid, numeric, date, text, text, numeric, text, text, text) from public, anon;
grant execute on function public.bank_record_receipt(text, uuid, numeric, date, text, text, numeric, text, text, text) to authenticated;

-- Money in or out tied to a booking, and money out that paid a bill (ERP or Zoho). No payment is recorded anywhere and profit is not changed.
create or replace function public.bank_link_booking(p_txn text, p_booking uuid, p_amount numeric, p_bill_source text, p_bill_ref text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.zoho_bank_txns; v_booking uuid := p_booking; v_bb uuid; v_total numeric; v_used numeric; v_no text; v_party text; v_me text; v_id uuid; v_kind text;
begin
  t := public._bank_take(p_txn, p_amount);
  if p_bill_source is not null or p_bill_ref is not null then
    if t.direction <> 'out' then raise exception 'Only money out can pay a bill.' using errcode = 'restrict_violation'; end if;
    if p_bill_source = 'erp' then
      select v.ff_shipment_id, round(coalesce(v.amount_inr, v.amount), 2), coalesce(nullif(v.vendor_invoice_no, ''), nullif(v.bill_no, '')), nullif(trim(v.vendor_name), '')
        into v_bb, v_total, v_no, v_party
        from public.vendor_bills v where v.tenant_id = t.tenant_id and v.id::text = p_bill_ref and coalesce(v.status, '') <> 'Rejected';
    elsif p_bill_source = 'zoho' then
      select z.ff_shipment_id, round(case when coalesce(nullif(z.currency, ''), 'INR') = 'INR' then z.total else z.total * coalesce(nullif(z.exchange_rate, 0), 1) end, 2),
             coalesce(nullif(z.number, ''), z.zoho_id), nullif(trim(z.party_name), '')
        into v_bb, v_total, v_no, v_party
        from public.zoho_books_docs z where z.tenant_id = t.tenant_id and z.kind = 'bill' and z.zoho_id = p_bill_ref and z.removed_at is null and z.status not in ('void', 'draft');
    else
      raise exception 'Pick an ERP or a Zoho bill.' using errcode = 'restrict_violation';
    end if;
    if v_total is null then raise exception 'That bill is not open (not found, rejected, void or draft).' using errcode = 'no_data_found'; end if;
    if v_booking is not null and v_bb is not null and v_booking <> v_bb then raise exception 'That bill is on another booking.' using errcode = 'restrict_violation'; end if;
    v_booking := coalesce(v_booking, v_bb);
    select coalesce(sum(l.amount), 0) into v_used from public.bank_txn_links l
     where l.tenant_id = t.tenant_id and l.kind = 'bill' and l.bill_source = p_bill_source and l.bill_ref = p_bill_ref and l.removed_at is null;
    if v_used + p_amount > v_total + 1 then
      raise exception 'That is more than is left on the bill (%).', to_char(greatest(v_total - v_used, 0), 'FM99999999990.00') using errcode = 'restrict_violation';
    end if;
    v_kind := 'bill';
  else
    if v_booking is null then raise exception 'Pick a booking.' using errcode = 'restrict_violation'; end if;
    v_kind := 'booking';
  end if;
  if v_booking is not null and not exists (select 1 from public.ff_shipments s where s.id = v_booking and s.tenant_id = t.tenant_id and s.deleted_at is null) then
    raise exception 'That booking does not exist.' using errcode = 'no_data_found';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.bank_txn_links (tenant_id, txn_id, direction, kind, amount, booking_id, bill_source, bill_ref, doc_no, party, note, created_by_name)
  values (t.tenant_id, t.txn_id, t.direction, v_kind, p_amount, v_booking, case when v_kind = 'bill' then p_bill_source end, case when v_kind = 'bill' then p_bill_ref end,
          v_no, v_party, nullif(left(trim(coalesce(p_note, '')), 200), ''), coalesce(v_me, 'Finance'))
  returning id into v_id;
  return jsonb_build_object('link', v_id, 'left', public._bank_txn_left(t.tenant_id, t.txn_id));
end $$;
revoke all on function public.bank_link_booking(text, uuid, numeric, text, text, text) from public, anon;
grant execute on function public.bank_link_booking(text, uuid, numeric, text, text, text) to authenticated;

-- Undo one link. A link that recorded a payment voids that payment (void_receipt: Admin only, as for any payment); the trigger below then
-- frees the bank line. Other links are simply marked removed.
create or replace function public.bank_unlink(p_link uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.bank_txn_links; v_me text;
begin
  if not public.bank_match_can() then raise exception 'Only people who can see the bank lines can match them.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  select * into k from public.bank_txn_links where id = p_link and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That match does not exist or is already removed.' using errcode = 'no_data_found'; end if;
  if k.receipt_id is not null and exists (select 1 from public.invoice_receipts r where r.id = k.receipt_id and r.voided_at is null) then
    perform public.void_receipt(k.receipt_id, left('Bank match removed: ' || trim(p_reason), 200));
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.bank_txn_links set removed_at = now(), removed_by_name = coalesce(v_me, 'Finance'), remove_reason = left(trim(p_reason), 200)
   where id = k.id and removed_at is null;
  return jsonb_build_object('left', public._bank_txn_left(k.tenant_id, k.txn_id));
end $$;
revoke all on function public.bank_unlink(uuid, text) from public, anon;
grant execute on function public.bank_unlink(uuid, text) to authenticated;

-- 6. payments voided or put back elsewhere -----------------------------------------------------------------------------------------
create or replace function public._bank_receipt_follow() returns trigger
language plpgsql security definer set search_path = public as $$
declare k public.bank_txn_links;
begin
  if tg_op = 'DELETE' then
    update public.bank_txn_links set removed_at = now(), removed_by_name = 'System', remove_reason = 'Payment deleted', receipt_id = null
     where receipt_id = old.id and removed_at is null;
    return old;
  end if;
  if old.voided_at is null and new.voided_at is not null then
    update public.bank_txn_links set removed_at = now(), removed_by_name = coalesce(new.voided_by_name, 'System'),
           remove_reason = left('Payment voided: ' || coalesce(new.void_reason, ''), 200)
     where receipt_id = new.id and removed_at is null;
  elsif old.voided_at is not null and new.voided_at is null then
    -- the payment is back (an invoice restore): its newest link comes back when the bank line still has room for it
    select * into k from public.bank_txn_links where receipt_id = new.id and removed_at is not null and remove_reason like 'Payment voided:%'
     order by removed_at desc limit 1;
    if found and not exists (select 1 from public.bank_txn_links x where x.receipt_id = new.id and x.removed_at is null)
       and public._bank_txn_left(k.tenant_id, k.txn_id) >= k.amount - 0.005 then
      update public.bank_txn_links set removed_at = null, removed_by_name = null, remove_reason = null where id = k.id;
    end if;
  end if;
  return new;
end $$;
revoke all on function public._bank_receipt_follow() from public, anon, authenticated;
drop trigger if exists bank_receipt_follow on public.invoice_receipts;
create trigger bank_receipt_follow after update of voided_at on public.invoice_receipts for each row execute function public._bank_receipt_follow();
drop trigger if exists bank_receipt_follow_del on public.invoice_receipts;
create trigger bank_receipt_follow_del before delete on public.invoice_receipts for each row execute function public._bank_receipt_follow();

-- 7. pickers --------------------------------------------------------------------------------------------------------------------
-- Open invoices for a manual match (number, customer, booking no. or HBL), in the bank line's currency.
create or replace function public.bank_invoice_search(p_q text, p_currency text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); v_q text := public._bank_norm(p_q); v_w text := '%' || lower(trim(coalesce(p_q, ''))) || '%';
begin
  if not public.bank_match_can() then raise exception 'Only people who can see the bank lines can match them.' using errcode = 'insufficient_privilege'; end if;
  if length(trim(coalesce(p_q, ''))) < 2 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(q.x order by q.d desc) from (
    select jsonb_build_object('invoice_id', i.id, 'doc_no', coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.proforma_no, ''), nullif(i.zoho_invoice_number, ''), '—'),
             'doc_kind', i.doc_kind, 'party', i.party_name, 'date', i.invoice_date, 'booking_id', i.ff_shipment_id, 'booking_ref', s.ref,
             'balance', public._invoice_balance(i.id), 'tds2', round(coalesce(i.subtotal, 0) * 0.02, 2)) as x, i.invoice_date as d
      from public.invoices i left join public.ff_shipments s on s.id = i.ff_shipment_id
     where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false)
       and coalesce(i.status, '') not in ('Cancelled', 'Void') and coalesce(nullif(i.currency, ''), 'INR') = coalesce(nullif(p_currency, ''), 'INR')
       and ((i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Draft') or (i.doc_kind = 'Proforma' and coalesce(i.made_in_erp, false)))
       and ((length(v_q) >= 2 and (public._bank_norm(i.erp_ref) like '%' || v_q || '%' or public._bank_norm(i.invoice_no) like '%' || v_q || '%'
              or public._bank_norm(i.proforma_no) like '%' || v_q || '%' or public._bank_norm(s.ref) like '%' || v_q || '%' or public._bank_norm(s.hbl_no) like '%' || v_q || '%'))
            or lower(coalesce(i.party_name, '')) like v_w)
       and public._invoice_balance(i.id) > 0.005
     limit 25) q), '[]'::jsonb);
end $$;
revoke all on function public.bank_invoice_search(text, text) from public, anon;
grant execute on function public.bank_invoice_search(text, text) to authenticated;

-- Bookings for a manual match (booking no., HBL, MBL), each with its open bills (ERP and Zoho) for money out.
create or replace function public.bank_booking_search(p_q text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); v_q text := public._bank_norm(p_q);
begin
  if not public.bank_match_can() then raise exception 'Only people who can see the bank lines can match them.' using errcode = 'insufficient_privilege'; end if;
  if length(v_q) < 3 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('booking_id', s.id, 'booking_ref', s.ref, 'hbl_no', s.hbl_no, 'mbl_no', s.mbl_no,
      'bills', coalesce((select jsonb_agg(b order by b ->> 'date') from (
          select jsonb_build_object('bill_source', 'erp', 'bill_ref', v.id::text, 'doc_no', coalesce(nullif(v.vendor_invoice_no, ''), nullif(v.bill_no, ''), '—'),
                   'party', v.vendor_name, 'date', v.bill_date, 'total', round(coalesce(v.amount_inr, v.amount), 2)) as b
            from public.vendor_bills v where v.tenant_id = v_t and v.ff_shipment_id = s.id and coalesce(v.status, '') <> 'Rejected'
          union all
          select jsonb_build_object('bill_source', 'zoho', 'bill_ref', z.zoho_id, 'doc_no', coalesce(nullif(z.number, ''), z.zoho_id), 'party', z.party_name, 'date', z.doc_date,
                   'total', round(case when coalesce(nullif(z.currency, ''), 'INR') = 'INR' then z.total else z.total * coalesce(nullif(z.exchange_rate, 0), 1) end, 2))
            from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.ff_shipment_id = s.id and z.removed_at is null
             and z.status not in ('void', 'draft') and coalesce(z.match_on, '') <> 'ERP') bb), '[]'::jsonb)) as x
      from public.ff_shipments s
     where s.tenant_id = v_t and s.deleted_at is null
       and (public._bank_norm(s.ref) like '%' || v_q || '%' or public._bank_norm(s.hbl_no) like '%' || v_q || '%' or public._bank_norm(s.mbl_no) like '%' || v_q || '%')
     order by s.ref desc limit 15) q), '[]'::jsonb);
end $$;
revoke all on function public.bank_booking_search(text) from public, anon;
grant execute on function public.bank_booking_search(text) to authenticated;

-- 8. on the booking ---------------------------------------------------------------------------------------------------------------
-- The bank lines linked to one booking (and to its invoices), for the booking's money page. Bank viewers only.
create or replace function public.bank_links_for_booking(p_booking uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.bank_match_can() then return null; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'direction', k.direction, 'amount', k.amount, 'doc_no', k.doc_no, 'party', k.party,
            'date', t.date, 'payee', t.payee, 'reference', t.reference, 'note', k.note, 'by', k.created_by_name) order by t.date, k.created_at)
      from public.bank_txn_links k join public.zoho_bank_txns t on t.tenant_id = k.tenant_id and t.txn_id = k.txn_id
     where k.tenant_id = v_t and k.removed_at is null
       and (k.booking_id = p_booking or k.invoice_id in (select i.id from public.invoices i where i.ff_shipment_id = p_booking and i.tenant_id = v_t))), '[]'::jsonb);
end $$;
revoke all on function public.bank_links_for_booking(uuid) from public, anon;
grant execute on function public.bank_links_for_booking(uuid) to authenticated;

-- 9. the tax invoice gate (Ameya 19 Dec: "if we match a payment from the live bank, there is no need to upload a payment advise file") --
-- A payment that is matched to a live bank line counts as having its payment advice. Everything else in 1611/1920 stays: the payment, the
-- UTR, the TDS declaration. Old body in 2010_undo.sql.
create or replace function public._rks_pay_missing(p_inv uuid) returns text[]
language plpgsql stable security definer set search_path to 'public' as $function$
declare i public.invoices%rowtype; m text[] := '{}'; v_cash int; v_noadv int; v_noref int;
begin
  select * into i from public.invoices where id = p_inv;
  if not found then return m; end if;
  select count(*) filter (where r.amount > 0),
         count(*) filter (where r.amount > 0 and coalesce(trim(r.proof_path), '') = ''
                            and not exists (select 1 from public.bank_txn_links k where k.receipt_id = r.id and k.removed_at is null)),
         count(*) filter (where r.amount > 0 and coalesce(trim(r.reference), '') = '')
    into v_cash, v_noadv, v_noref
    from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null;
  if v_cash = 0 or public._invoice_balance(i.id) > 0.005 then m := m || 'Payment pending'::text; end if;
  if v_cash = 0 or v_noadv > 0 then m := m || 'Payment advice pending'::text; end if;
  if v_cash = 0 or v_noref > 0 then m := m || 'UTR pending'::text; end if;
  if public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id) then m := m || 'TDS declaration pending'::text; end if;
  return m;
end $function$;

commit;
