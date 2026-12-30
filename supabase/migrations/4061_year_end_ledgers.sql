-- 4061 · Year-end ledgers, all three companies (Siddharth, 30 Dec): "in the end of financial year (30 days before) there should be a popup where we have to ask all
-- customers who we have invoiced and received payments for their ledger for that year to reconcile in zoho and in the erp, we can also upload the ledger ... make this compulsory".
-- One line per customer and financial year: asked (when, how, by whom), their ledger file and the lines read from it, what the check found, closed.
-- First year: 2026-27, so the first pop-up is on 2 March 2027 (the last 30 days of March year end). Who: Admins and staff who may work in Receivables (at Fedrex: Invoices).
-- Undo: 4061_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4061 and signature = '(done)') then raise exception '4061 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';

create table public.year_ledgers (
  tenant_id uuid not null references public.tenants(id), fy text not null check (fy ~ '^[0-9]{4}$'), party_id uuid not null, party_name text not null default '',
  asked_at timestamptz, asked_how text, asked_by uuid, asked_by_name text, asked_times int not null default 0,
  file_path text, file_name text, received_at timestamptz, received_by uuid, received_by_name text, lines jsonb, their_closing numeric, flipped boolean not null default false,
  our_closing numeric, zoho_closing numeric, differences int, checked_at timestamptz,
  closed_at timestamptz, closed_by uuid, closed_by_name text, close_note text, skipped boolean not null default false,
  history jsonb not null default '[]'::jsonb, primary key (tenant_id, fy, party_id));
alter table public.year_ledgers enable row level security;
revoke all on public.year_ledgers from public, anon, authenticated;
comment on table public.year_ledgers is '4061: the customer ledgers asked for and checked at each year end. Read and written by functions only.';

create function public._year_ledger_may(p_use boolean) returns boolean language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); w text := case when p_use then '.use' else '.view' end;
begin
  if auth.uid() is null or v_t is null or not public.is_staff() then return false; end if;
  if public.is_fedrex_tenant(v_t) then return public.is_company_admin(v_t) or public.cfs_can('cfs.invoices' || w); end if;
  if not public._rks_pay_rules(v_t) then return false; end if;
  begin perform public.fin_gate(array['fin.receivables' || w]); return true; exception when insufficient_privilege then return false; end;
end $f$;

/** Today in India. Apart, so that a test can set another day. */
create function public._year_ledger_today() returns date language sql stable set search_path to 'public' as $f$ select (now() at time zone 'Asia/Kolkata')::date $f$;

/** Every customer invoiced, or paid by, in this period. Agents are not customers here: they have their statement of account. */
create function public._year_ledger_customers(p_t uuid, p_from date, p_to date) returns table(party_id uuid, name text, gstin text, email text, phone text, invoiced numeric, received numeric, documents int)
 language plpgsql stable security definer set search_path to 'public' as $f$
#variable_conflict use_column
begin
  if public.is_fedrex_tenant(p_t) then return query
    with recursive root as (
      select c.id, c.id as top, c.merged_into, 0 as d from public.cfs_customers c where c.tenant_id = p_t
      union all select r.id, c.id, c.merged_into, r.d + 1 from root r join public.cfs_customers c on c.id = r.merged_into and c.tenant_id = p_t where r.d < 10),
    own as (select id, top from root where merged_into is null),
    m as (
      select x.customer_id as c, x.total as inv, 0::numeric as rec, 1 as n from public.cfs_invoices x where x.tenant_id = p_t and x.status = 'issued' and x.deleted_at is null and x.invoice_date between p_from and p_to
      union all select x.customer_id, 0, r.amount + r.tds_amount, 0 from public.cfs_receipts r join public.cfs_invoices x on x.id = r.invoice_id
        where r.tenant_id = p_t and r.voided_at is null and r.advance_id is null and r.received_on between p_from and p_to
      union all select a.customer_id, 0, a.amount, 0 from public.cfs_advances a where a.tenant_id = p_t and a.voided_at is null and a.kind <> 'refund' and a.received_on between p_from and p_to)
    select c.id, c.name, c.gstin, nullif(trim(c.email), ''), nullif(trim(c.phone), ''), round(sum(m.inv), 2), round(sum(m.rec), 2), sum(m.n)::int
      from m join own on own.id = m.c join public.cfs_customers c on c.id = own.top group by 1, 2, 3, 4, 5;
    return;
  end if;
  return query
    with inv as (
      select i.id, i.party_id as p, i.doc_kind, coalesce(i.invoice_date, i.created_at::date) as d, i.grand_total, i.paid_at, i.paid_amount,
             coalesce(i.total_inr, i.grand_total * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(nullif(i.fx_rate, 0), 1) end, 0) as inr
        from public.invoices i where i.tenant_id = p_t and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false) and i.party_id is not null
         and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void') and (i.doc_kind = 'Tax Invoice' or (i.doc_kind = 'Debit Note' and (i.against_invoice_id is not null or not public._is_agent_party(p_t, i.party_id))))),
    m as (
      select inv.p, inv.inr as inv, 0::numeric as rec, 1 as n from inv where inv.d between p_from and p_to
      union all select inv.p, 0, (r.amount + r.tds_amount + r.round_off) * case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end, 0
        from public.invoice_receipts r join inv on inv.id = r.invoice_id where r.voided_at is null and not coalesce(r.is_test, false) and r.received_on between p_from and p_to
         and not exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id)
      union all select inv.p, 0, inv.inr, 0 from inv where inv.doc_kind = 'Tax Invoice' and inv.paid_at::date between p_from and p_to
         and not exists (select 1 from public.invoice_receipts r where r.invoice_id = inv.id and r.voided_at is null and not coalesce(r.is_test, false))
      union all select a.party_id, 0, a.amount_inr, 0 from public.party_advances a where a.tenant_id = p_t and a.direction = 'Received' and a.voided_at is null and a.paid_on between p_from and p_to)
    select p.id, coalesce(nullif(p.display_name, ''), p.legal_name), p.gstin, nullif(trim(p.email), ''), nullif(trim(p.phone), ''), round(sum(m.inv), 2), round(sum(m.rec), 2), sum(m.n)::int
      from m join public.parties p on p.id = m.p and p.tenant_id = p_t where not coalesce(p.is_self, false) group by 1, 2, 3, 4, 5;
end $f$;

/** The year this is about. In the last 30 days of March: this year. After it: the year that ended, until its last customer is closed. Else this year, not started yet. */
create function public._year_ledger_year(p_t uuid) returns table(fy text, from_ date, to_ date, starts date, open_ boolean) language plpgsql stable security definer set search_path to 'public' as $f$
declare d date := public._year_ledger_today(); y int := extract(year from d)::int - case when extract(month from d) < 4 then 1 else 0 end; f date := make_date(y, 4, 1); t date := make_date(y + 1, 3, 31); v_before text;
begin
  if d >= t - 29 then return query select public.fy_code(f::timestamptz + interval '12 hours'), f, t, t - 29, true; return; end if;
  if y - 1 >= 2026 then
    v_before := public.fy_code(make_date(y - 1, 4, 1)::timestamptz + interval '12 hours');
    if exists (select 1 from public._year_ledger_customers(p_t, make_date(y - 1, 4, 1), f - 1) c left join public.year_ledgers l on l.tenant_id = p_t and l.fy = v_before and l.party_id = c.party_id where l.closed_at is null) then
      return query select v_before, make_date(y - 1, 4, 1), f - 1, f - 30, true; return;
    end if;
  end if;
  return query select public.fy_code(f::timestamptz + interval '12 hours'), f, t, t - 29, false;
end $f$;

/** The list: every customer of the year with how far their ledger is. */
-- p_if_open: the pop-up asks on every opening of the ERP, and gets null at once outside the year-end weeks
create function public.year_ledger_list(p_if_open boolean default false) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); y record; v jsonb;
begin
  if p_if_open and (public._year_ledger_today() < date '2027-03-02' or not public._year_ledger_may(true)) then return null; end if;
  if not public._year_ledger_may(false) then raise exception 'You do not have access to the year-end ledgers.' using errcode = 'insufficient_privilege'; end if;
  select * into y from public._year_ledger_year(v_t);
  if p_if_open and not y.open_ then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('party_id', c.party_id, 'name', c.name, 'gstin', c.gstin,
      'email', coalesce(c.email, (select nullif(trim(z.email), '') from public.party_zoho_links k join public.zoho_contacts z on z.tenant_id = v_t and z.zoho_contact_id = k.zoho_contact_id where k.party_id = c.party_id and k.tenant_id = v_t limit 1),
        (select x.email from public.cfs_party_contacts x where x.tenant_id = v_t and x.owner_table = 'cfs_customers' and x.owner_id = c.party_id and x.active and trim(coalesce(x.email, '')) <> '' order by x.created_at limit 1)),
      'phone', coalesce(c.phone, (select nullif(trim(z.phone), '') from public.party_zoho_links k join public.zoho_contacts z on z.tenant_id = v_t and z.zoho_contact_id = k.zoho_contact_id where k.party_id = c.party_id and k.tenant_id = v_t limit 1),
        (select x.phone from public.cfs_party_contacts x where x.tenant_id = v_t and x.owner_table = 'cfs_customers' and x.owner_id = c.party_id and x.active and trim(coalesce(x.phone, '')) <> '' order by x.created_at limit 1)), 'invoiced', c.invoiced, 'received', c.received, 'documents', c.documents,
      'asked_at', l.asked_at, 'asked_how', l.asked_how, 'asked_by', l.asked_by_name, 'asked_times', coalesce(l.asked_times, 0), 'file_path', l.file_path, 'file_name', l.file_name, 'received_at', l.received_at, 'received_by', l.received_by_name,
      'their_closing', l.their_closing, 'our_closing', l.our_closing, 'zoho_closing', l.zoho_closing, 'differences', l.differences, 'closed_at', l.closed_at, 'closed_by', l.closed_by_name, 'close_note', l.close_note, 'skipped', coalesce(l.skipped, false),
      'state', case when l.closed_at is not null then 'closed' when l.file_path is not null then 'received' when l.asked_at is not null then 'asked' else 'todo' end) order by c.name), '[]'::jsonb) into v
    from public._year_ledger_customers(v_t, y.from_, y.to_) c left join public.year_ledgers l on l.tenant_id = v_t and l.fy = y.fy and l.party_id = c.party_id;
  return jsonb_build_object('fy', y.fy, 'from', y.from_, 'to', y.to_, 'starts', y.starts, 'open', y.open_, 'today', public._year_ledger_today(), 'may_use', public._year_ledger_may(true),
    'admin', public.is_company_admin(v_t), 'zoho', exists (select 1 from public.zoho_connections z where z.tenant_id = v_t and z.connected), 'rows', v);
end $f$;

create function public._year_ledger_check(p_party uuid) returns text language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); y record;
begin
  if not public._year_ledger_may(true) then raise exception 'Only an Admin, or staff who may work in Receivables, can do this.' using errcode = 'insufficient_privilege'; end if;
  select * into y from public._year_ledger_year(v_t);
  if not exists (select 1 from public._year_ledger_customers(v_t, y.from_, y.to_) c where c.party_id = p_party) then raise exception 'This customer has no invoice or payment in the year.'; end if;
  if exists (select 1 from public.year_ledgers l where l.tenant_id = v_t and l.fy = y.fy and l.party_id = p_party and l.closed_at is not null) then raise exception 'This customer''s year is closed. An Admin can open it again.'; end if;
  return y.fy;
end $f$;

create function public.year_ledger_asked(p_parties uuid[], p_how text) returns int language plpgsql security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_fy text; p uuid; v_name text; n int := 0;
begin
  if p_how is null or p_how not in ('Mail', 'WhatsApp', 'Phone or in person') then raise exception 'Say how the customer was asked.'; end if;
  select name into v_name from public.profiles where id = auth.uid();
  foreach p in array coalesce(p_parties, '{}'::uuid[]) loop
    v_fy := public._year_ledger_check(p);
    insert into public.year_ledgers as l (tenant_id, fy, party_id, party_name, asked_at, asked_how, asked_by, asked_by_name, asked_times)
      values (v_t, v_fy, p, coalesce((select coalesce(nullif(display_name, ''), legal_name) from public.parties where id = p and tenant_id = v_t), (select name from public.cfs_customers where id = p and tenant_id = v_t), ''), now(), p_how, auth.uid(), v_name, 1)
      on conflict (tenant_id, fy, party_id) do update set asked_at = now(), asked_how = excluded.asked_how, asked_by = excluded.asked_by, asked_by_name = excluded.asked_by_name, asked_times = l.asked_times + 1,
        history = l.history || case when l.asked_at is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('asked_at', l.asked_at, 'how', l.asked_how, 'by', l.asked_by_name)) end;
    n := n + 1;
  end loop;
  return n;
end $f$;

/** Our side of one customer: every invoice, note, receipt (its TDS told apart) and advance up to the last day of the year; and what was saved from their ledger. */
create function public.year_ledger_one(p_party uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); y record; v_docs jsonb; v_open jsonb; v_row jsonb; v_ids uuid[];
begin
  if not public._year_ledger_may(false) then raise exception 'You do not have access to the year-end ledgers.' using errcode = 'insufficient_privilege'; end if;
  select * into y from public._year_ledger_year(v_t);
  if public.is_fedrex_tenant(v_t) then
    if not exists (select 1 from public.cfs_customers where id = p_party and tenant_id = v_t) then raise exception 'Customer not found.'; end if;
    with recursive own as (select p_party as id, 0 as d union select c.id, o.d + 1 from own o join public.cfs_customers c on c.merged_into = o.id and c.tenant_id = v_t where o.d < 10) select array_agg(id) into v_ids from own;
    with inv as (select x.id, x.invoice_no, x.proforma_no, x.invoice_date, x.status, x.total, x.deleted_at from public.cfs_invoices x where x.tenant_id = v_t and x.customer_id = any (v_ids)),
    docs as (
      select 'Sales invoice' as kind, inv.invoice_date as date, inv.invoice_no as ref, null::text as booking, inv.total as amount_inr, 0::numeric as tds, null::text as utr, inv.id from inv where inv.status = 'issued' and inv.deleted_at is null
      union all select case n.kind when 'credit' then 'Credit note' else 'Debit note' end, n.note_date, n.note_no, inv.invoice_no, case when n.total > 0 then n.total else n.amount + n.gst end, 0, null, n.id
        from public.cfs_notes n join inv on inv.id = n.invoice_id where n.status = 'approved' and inv.status = 'issued' and inv.deleted_at is null
      union all select 'Receipt', r.received_on, coalesce(inv.invoice_no, inv.proforma_no), null, case when r.advance_id is null then r.amount else 0 end + case when inv.status = 'cancelled' or inv.deleted_at is not null then 0 else r.tds_amount end,
             case when inv.status = 'cancelled' or inv.deleted_at is not null then 0 else r.tds_amount end, r.reference, r.id
        from public.cfs_receipts r join inv on inv.id = r.invoice_id where r.voided_at is null
      union all select case when a.kind = 'refund' then 'Payment made' else 'Advance received' end, a.received_on, a.adv_no, null, a.amount, 0, a.reference, a.id
        from public.cfs_advances a where a.tenant_id = v_t and a.customer_id = any (v_ids) and a.voided_at is null)
    select coalesce(jsonb_agg(to_jsonb(docs) order by docs.date, docs.ref), '[]'::jsonb) into v_docs from docs where docs.date <= y.to_ and docs.amount_inr <> 0;
  else
    select jsonb_build_object('amount', coalesce(p.opening_balance, 0), 'date', p.opening_balance_date) into v_open from public.parties p where p.id = p_party and p.tenant_id = v_t;
    if v_open is null then raise exception 'Customer not found.'; end if;
    with inv as (
      select i.id, i.doc_kind, i.grand_total, i.paid_at, i.paid_amount, i.zoho_invoice_number, coalesce(i.invoice_date, i.created_at::date) as d, coalesce(i.erp_ref, i.zoho_invoice_number, i.invoice_no, 'Document') as ref,
             coalesce(i.total_inr, i.grand_total * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(nullif(i.fx_rate, 0), 1) end, 0) as inr, coalesce(f.ref, b.booking_ref) as booking
        from public.invoices i left join public.ff_shipments f on f.id = i.ff_shipment_id left join public.bookings b on b.id = i.booking_id and b.tenant_id = v_t
       where i.tenant_id = v_t and i.party_id = p_party and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void')
         and (i.doc_kind = 'Tax Invoice' or (i.doc_kind in ('Debit Note', 'Credit Note') and (i.against_invoice_id is not null or not public._is_agent_party(v_t, i.party_id))))),
    docs as (
      select case inv.doc_kind when 'Tax Invoice' then 'Sales invoice' when 'Debit Note' then 'Debit note' else 'Credit note' end as kind, inv.d as date, inv.ref, inv.booking, round(inv.inr, 2) as amount_inr, 0::numeric as tds, null::text as utr,
             inv.id, inv.zoho_invoice_number as alt_ref, null::text as zoho_id from inv
      union all select 'Receipt', r.received_on, inv.ref, inv.booking, round((r.amount + r.tds_amount + r.round_off) * k.rate, 2), round(r.tds_amount * k.rate, 2), r.reference, r.id, null,
             (select s.zoho_payment_id::text from public.zoho_payment_suggestions s where s.receipt_id = r.id limit 1)
        from public.invoice_receipts r join inv on inv.id = r.invoice_id cross join lateral (select case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end as rate) k
       where r.voided_at is null and not coalesce(r.is_test, false) and not exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id)
      union all select 'Receipt', inv.paid_at::date, inv.ref, inv.booking, round(coalesce(inv.paid_amount, inv.grand_total) * case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end, 2), 0, null, null, null, null
        from inv where inv.doc_kind = 'Tax Invoice' and inv.paid_at is not null and not exists (select 1 from public.invoice_receipts r where r.invoice_id = inv.id and r.voided_at is null and not coalesce(r.is_test, false))
      union all select 'Advance received', a.paid_on, 'Advance', null, round(a.amount_inr, 2), 0, a.reference, a.id, null, null
        from public.party_advances a where a.tenant_id = v_t and a.party_id = p_party and a.direction = 'Received' and a.voided_at is null)
    select coalesce(jsonb_agg(to_jsonb(docs) order by docs.date, docs.ref), '[]'::jsonb) into v_docs from docs where docs.date <= y.to_ and docs.amount_inr <> 0;
  end if;
  select to_jsonb(l) - 'tenant_id' - 'asked_by' - 'received_by' - 'closed_by' into v_row from public.year_ledgers l where l.tenant_id = v_t and l.fy = y.fy and l.party_id = p_party;
  return jsonb_build_object('docs', v_docs, 'opening', v_open, 'saved', v_row);
end $f$;

/** Their ledger is in: the file, the lines read from it and what the check found. A ledger sent again takes its place; the one before stays in the history. */
create function public.year_ledger_save(p_party uuid, p_path text, p_name text, p_lines jsonb, p_their numeric, p_flipped boolean, p_ours numeric, p_zoho numeric, p_differences int) returns void language plpgsql security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_fy text := public._year_ledger_check(p_party); v_name text; l public.year_ledgers%rowtype;
begin
  if p_path is null or p_path not like v_t::text || '/' || v_fy || '/' || p_party::text || '/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'year-ledgers' and o.name = p_path) then raise exception 'Upload the ledger file first.'; end if;
  if p_their is null then raise exception 'Type the closing balance of their ledger.'; end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) > 20000 then raise exception 'The lines of this ledger could not be kept.'; end if;
  select name into v_name from public.profiles where id = auth.uid();
  select * into l from public.year_ledgers x where x.tenant_id = v_t and x.fy = v_fy and x.party_id = p_party for update;
  if not found then
    insert into public.year_ledgers (tenant_id, fy, party_id, party_name) values (v_t, v_fy, p_party, coalesce((select coalesce(nullif(display_name, ''), legal_name) from public.parties where id = p_party and tenant_id = v_t), (select name from public.cfs_customers where id = p_party and tenant_id = v_t), ''));
  elsif l.file_path is not null and l.file_path <> p_path then
    update public.year_ledgers x set history = x.history || jsonb_build_array(jsonb_build_object('file_path', l.file_path, 'file_name', l.file_name, 'received_at', l.received_at, 'by', l.received_by_name, 'their_closing', l.their_closing)) where x.tenant_id = v_t and x.fy = v_fy and x.party_id = p_party;
  end if;
  update public.year_ledgers x set file_path = p_path, file_name = left(p_name, 200), received_at = case when l.file_path is not distinct from p_path then l.received_at else now() end, received_by = auth.uid(), received_by_name = v_name,
      lines = coalesce(p_lines, '[]'::jsonb), their_closing = round(p_their, 2), flipped = coalesce(p_flipped, false), our_closing = round(p_ours, 2), zoho_closing = round(p_zoho, 2), differences = greatest(coalesce(p_differences, 0), 0), checked_at = now()
    where x.tenant_id = v_t and x.fy = v_fy and x.party_id = p_party;
end $f$;

/** Close one customer's year: their ledger is in; with a difference left, a word on why. An Admin may close one without a ledger, with the reason. Open again: Admin. */
create function public.year_ledger_close(p_party uuid, p_note text, p_without boolean default false) returns void language plpgsql security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_fy text := public._year_ledger_check(p_party); l public.year_ledgers%rowtype; v_note text := nullif(trim(coalesce(p_note, '')), ''); v_name text;
begin
  select name into v_name from public.profiles where id = auth.uid();
  select * into l from public.year_ledgers x where x.tenant_id = v_t and x.fy = v_fy and x.party_id = p_party for update;
  if coalesce(p_without, false) then
    if not public.is_company_admin(v_t) then raise exception 'Only an Admin can close a customer without their ledger.' using errcode = 'insufficient_privilege'; end if;
    if v_note is null then raise exception 'Type why no ledger is needed.'; end if;
    insert into public.year_ledgers (tenant_id, fy, party_id, party_name) values (v_t, v_fy, p_party, coalesce((select coalesce(nullif(display_name, ''), legal_name) from public.parties where id = p_party and tenant_id = v_t), (select name from public.cfs_customers where id = p_party and tenant_id = v_t), '')) on conflict do nothing;
  else
    if l.file_path is null then raise exception 'Upload the customer''s ledger first.'; end if;
    if (coalesce(l.differences, 0) > 0 or abs(coalesce(l.their_closing, 0) - coalesce(l.our_closing, 0)) > 1 or (l.zoho_closing is not null and abs(l.zoho_closing - coalesce(l.our_closing, 0)) > 1)) and v_note is null then
      raise exception 'There is still a difference. Type what it is before closing.'; end if;
  end if;
  update public.year_ledgers x set closed_at = now(), closed_by = auth.uid(), closed_by_name = v_name, close_note = left(v_note, 1000), skipped = coalesce(p_without, false) where x.tenant_id = v_t and x.fy = v_fy and x.party_id = p_party;
end $f$;

create function public.year_ledger_reopen(p_party uuid) returns void language plpgsql security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_name text;
begin
  if not public._year_ledger_may(true) or not public.is_company_admin(v_t) then raise exception 'Only an Admin can open it again.' using errcode = 'insufficient_privilege'; end if;
  select name into v_name from public.profiles where id = auth.uid();
  update public.year_ledgers x set history = x.history || jsonb_build_array(jsonb_build_object('closed_at', x.closed_at, 'by', x.closed_by_name, 'note', x.close_note, 'reopened_at', now(), 'reopened_by', v_name)), closed_at = null, closed_by = null, closed_by_name = null, close_note = null, skipped = false
    where x.tenant_id = v_t and x.party_id = p_party and x.closed_at is not null and x.fy = (select y.fy from public._year_ledger_year(v_t) y);
end $f$;

-- the files: only for those who may work on the list; nothing is replaced or deleted
insert into storage.buckets (id, name, public, file_size_limit) values ('year-ledgers', 'year-ledgers', false, 15728640) on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
create function public.year_ledger_file_ok(p_name text, p_use boolean) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select split_part(p_name, '/', 1) = public.auth_tenant_id()::text and public._year_ledger_may(p_use) $f$;
create policy "year ledgers read" on storage.objects for select to authenticated using (bucket_id = 'year-ledgers' and public.year_ledger_file_ok(name, false));
create policy "year ledgers insert" on storage.objects for insert to authenticated with check (bucket_id = 'year-ledgers' and public.year_ledger_file_ok(name, true));

revoke all on function public._year_ledger_may(boolean), public._year_ledger_today(), public._year_ledger_customers(uuid, date, date), public._year_ledger_year(uuid), public._year_ledger_check(uuid) from public, anon, authenticated;
revoke all on function public.year_ledger_list(boolean), public.year_ledger_one(uuid), public.year_ledger_asked(uuid[], text), public.year_ledger_save(uuid, text, text, jsonb, numeric, boolean, numeric, numeric, int),
  public.year_ledger_close(uuid, text, boolean), public.year_ledger_reopen(uuid), public.year_ledger_file_ok(text, boolean) from public, anon;
grant execute on function public.year_ledger_list(boolean), public.year_ledger_one(uuid), public.year_ledger_asked(uuid[], text), public.year_ledger_save(uuid, text, text, jsonb, numeric, boolean, numeric, numeric, int),
  public.year_ledger_close(uuid, text, boolean), public.year_ledger_reopen(uuid), public.year_ledger_file_ok(text, boolean) to authenticated;
insert into public._functions_before (migration, signature, body) values (4061, '(done)', 'select 1');
notify pgrst, 'reload schema';
