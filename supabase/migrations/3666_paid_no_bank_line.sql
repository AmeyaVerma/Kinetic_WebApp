-- A second run stops here and changes nothing; 3666_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3666 and signature = '(done)') then raise exception '3666 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3666 Marked paid, but no bank line after 3 days (D5). Admins only. Switch: no_bank_line (RKS and Kinetic).
-- What counts: payments received, payments made on vendor bills, and vendor bills marked paid with no payment behind them. Left out: voided payments, payments with no money in them (TDS only),
-- parts of an advance (that money came earlier), cash (counted on its own line) and anything whose UTR stands on a bank line. Three days are counted from the payment date or the day it was entered,
-- whichever is later. The start is bank_from in rks_check_settings (RKS 20 Dec 2026); older ones are given separately. A company whose bank is not connected gets no list at all.
-- paid_no_bank_line() gives only the rows that need somebody (its count is the count for the morning summary); paid_no_bank_state() gives the whole card.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

create table if not exists public.paid_line_ok (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null check (kind in ('receipt', 'purchase', 'bill')), ref_id uuid not null, reason text not null check (length(btrim(reason)) >= 4),
  by_id uuid, by_name text, at timestamptz not null default now(), undone_at timestamptz, undone_by_name text);
create unique index if not exists paid_line_ok_one on public.paid_line_ok (kind, ref_id) where undone_at is null;
create index if not exists paid_line_ok_tenant on public.paid_line_ok (tenant_id);
alter table public.paid_line_ok enable row level security;
drop policy if exists "paid line ok read" on public.paid_line_ok;
create policy "paid line ok read" on public.paid_line_ok for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));
revoke all on public.paid_line_ok from anon, authenticated; grant select on public.paid_line_ok to authenticated;
-- a match put on a payment that was recorded before it: taking the match off leaves the payment as it is
alter table public.bank_txn_links add column if not exists paid_before boolean not null default false;
-- which payment of a bill that is paid in parts the bank line is; empty when the bill was matched as a whole
alter table public.bank_txn_links add column if not exists purchase_payment_id uuid references public.purchase_payments(id) on delete set null;
create index if not exists bank_txn_links_purchase_payment on public.bank_txn_links (purchase_payment_id) where purchase_payment_id is not null;

create or replace function public._paid_bank_connected(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$ select exists (select 1 from public.zoho_bank_txns t where t.tenant_id = p_tenant) $$;

create or replace function public._paid_no_bank_line(p_tenant uuid) returns table (kind text, id uuid, invoice_id uuid, number text, party text, amount numeric, currency text, paid_on date, days int, reference text, mode text, by_name text, booking_ref text, freight boolean, older boolean, cash boolean, reason text)
language sql stable security definer set search_path to 'public' as $$
  with d as (select (now() at time zone 'Asia/Kolkata')::date today, coalesce((select c.bank_from from public.rks_check_settings c where c.tenant_id = p_tenant), (select min(t.date) from public.zoho_bank_txns t where t.tenant_id = p_tenant)) from_),
  -- a bill paid in parts: a bank line tied to one part covers that part; one tied to the whole bill covers its parts from the oldest, as far as its money goes
  part as (select p.id, exists (select 1 from public.bank_txn_links k where k.purchase_payment_id = p.id and k.removed_at is null) own, p.bill_id, p.amount_inr, p.paid_on, p.created_at from public.purchase_payments p where p.tenant_id = p_tenant),
  bill_link as (select k.bill_ref, sum(k.amount) all_, coalesce(sum(k.amount) filter (where k.purchase_payment_id is null), 0) whole from public.bank_txn_links k where k.tenant_id = p_tenant and k.removed_at is null and k.kind = 'bill' and k.bill_source = 'erp' group by 1),
  covered as (select x.id from (select q.id, q.bill_id, sum(q.amount_inr) over (partition by q.bill_id order by q.paid_on, q.created_at, q.id) upto from part q where not q.own) x join bill_link l on l.bill_ref = x.bill_id::text and x.upto <= l.whole + 1
              union all select q.id from part q where q.own),
  r as (
    select 'receipt' k, r.id, i.id inv, coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), i.proforma_no) no_, i.party_name party, r.amount amt, coalesce(nullif(r.currency, ''), 'INR') cur, r.received_on on_, (r.created_at at time zone 'Asia/Kolkata')::date made,
           r.reference ref, r.mode, r.created_by_name who, coalesce(s.ref, b.booking_ref) bk, s.id is not null ff
      from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id left join public.ff_shipments s on s.id = i.ff_shipment_id left join public.bookings b on i.ff_shipment_id is null and b.id = i.booking_id
     where r.tenant_id = p_tenant and r.voided_at is null and r.amount > 0 and i.deleted_at is null and not coalesce(i.is_test, false) and i.type = 'AR'
       and not exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id)
       and not exists (select 1 from public.bank_txn_links k where k.receipt_id = r.id and k.removed_at is null)
       and (r.mode = 'Cash' or not exists (select 1 from public.zoho_bank_txns t where t.tenant_id = p_tenant and t.removed_at is null and t.direction = 'in' and t.date between r.received_on - 10 and r.received_on + 10 and public._utr_on_line(r.reference, t.reference, t.description)))
    union all
    select 'purchase', p.id, v.id, coalesce(nullif(v.vendor_invoice_no, ''), v.bill_no), v.vendor_name, p.amount_inr, 'INR', p.paid_on, (p.created_at at time zone 'Asia/Kolkata')::date,
           p.utr, 'Bank transfer', (select f.name from public.profiles f where f.id = p.paid_by), coalesce(s.ref, b.booking_ref), s.id is not null
      from public.purchase_payments p join public.vendor_bills v on v.id = p.bill_id left join public.ff_shipments s on s.id = v.ff_shipment_id left join public.bookings b on v.ff_shipment_id is null and b.id = v.booking_id
     where p.tenant_id = p_tenant and not exists (select 1 from public.party_advance_uses u where u.payment_id = p.id) and p.id not in (select c.id from covered c)
       and not exists (select 1 from public.zoho_bank_txns t where t.tenant_id = p_tenant and t.removed_at is null and t.direction = 'out' and t.date between p.paid_on - 10 and p.paid_on + 10 and public._utr_on_line(p.utr, t.reference, t.description))
    union all
    select 'bill', v.id, v.id, coalesce(nullif(v.vendor_invoice_no, ''), v.bill_no), v.vendor_name, coalesce(v.amount_inr, v.amount) - coalesce(v.tds_amount, 0) - coalesce(l.all_, 0), 'INR', (v.paid_at at time zone 'Asia/Kolkata')::date, (v.paid_at at time zone 'Asia/Kolkata')::date,
           null, null, null, coalesce(s.ref, b.booking_ref), s.id is not null
      from public.vendor_bills v left join public.ff_shipments s on s.id = v.ff_shipment_id left join public.bookings b on v.ff_shipment_id is null and b.id = v.booking_id left join bill_link l on l.bill_ref = v.id::text
     where v.tenant_id = p_tenant and v.status = 'Paid' and v.paid_at is not null and not exists (select 1 from public.purchase_payments p where p.bill_id = v.id) and (l.bill_ref is null or coalesce(v.amount_inr, v.amount) - coalesce(v.tds_amount, 0) - l.all_ > 1))
  select r.k, r.id, r.inv, r.no_::text, r.party::text, r.amt, r.cur, r.on_, d.today - r.on_, nullif(btrim(r.ref), ''), r.mode, r.who, r.bk::text, r.ff, r.on_ < d.from_, coalesce(r.mode = 'Cash', false), o.reason
    from r cross join d left join public.paid_line_ok o on o.kind = r.k and o.ref_id = r.id and o.undone_at is null
   where public._paid_bank_connected(p_tenant) and (r.mode = 'Cash' or greatest(r.on_, r.made) < d.today - 3) $$;

create or replace function public._paid_line_gate() returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_t is null or not public.is_admin() or not public.feature_on(v_t, 'no_bank_line') then raise exception 'Only an Admin can see payments with no bank line.' using errcode = 'insufficient_privilege'; end if;
  return v_t;
end $$;

-- the rows that need somebody, oldest first
create or replace function public.paid_no_bank_line() returns table (kind text, id uuid, invoice_id uuid, number text, party text, amount numeric, currency text, paid_on date, days int, reference text, mode text, by_name text, booking_ref text, freight boolean)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  return query select x.kind, x.id, x.invoice_id, x.number, x.party, x.amount, x.currency, x.paid_on, x.days, x.reference, x.mode, x.by_name, x.booking_ref, x.freight
    from public._paid_no_bank_line(public._paid_line_gate()) x where not x.older and not x.cash and x.reason is null order by x.paid_on, x.number;
end $$;
-- the card: connected or not, the rows, the older ones, the cash, and what an Admin said is right
create or replace function public.paid_no_bank_state() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public._paid_line_gate(); v jsonb;
begin
  if not public._paid_bank_connected(v_t) then return jsonb_build_object('connected', false); end if;
  with x as materialized (select * from public._paid_no_bank_line(v_t))
  select jsonb_build_object('connected', true, 'from', (select c.bank_from from public.rks_check_settings c where c.tenant_id = v_t),
    'rows', coalesce((select jsonb_agg(to_jsonb(x) - 'older' - 'cash' - 'reason' order by x.paid_on, x.number) from x where not older and not cash and reason is null), '[]'::jsonb),
    'older', coalesce((select jsonb_agg(to_jsonb(x) - 'older' - 'cash' - 'reason' order by x.paid_on, x.number) from x where older and not cash and reason is null), '[]'::jsonb),
    'right', coalesce((select jsonb_agg(to_jsonb(x) - 'older' - 'cash' order by x.paid_on, x.number) from x where not cash and reason is not null), '[]'::jsonb),
    'cash', (select jsonb_build_object('count', count(*), 'inr', coalesce(sum(x.amount * case when x.currency = 'INR' then 1 else coalesce((select nullif(i.fx_rate, 0) from public.invoices i where i.id = x.invoice_id), 1) end), 0)) from x where cash)) into v;
  return v;
end $$;

-- "This is right", with a reason; an empty reason takes it back
create or replace function public.paid_line_right(p_kind text, p_id uuid, p_reason text, p_undo boolean default false) returns text language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._paid_line_gate(); v_me text;
begin
  select name into v_me from public.profiles where id = auth.uid();
  if coalesce(p_undo, false) then
    update public.paid_line_ok o set undone_at = now(), undone_by_name = coalesce(v_me, 'Admin') where o.tenant_id = v_t and o.kind = p_kind and o.ref_id = p_id and o.undone_at is null;
    if not found then raise exception 'Nothing to take back.' using errcode = 'no_data_found'; end if;
    return 'Back on the list.';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 4 then raise exception 'Say why this is right.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public._paid_no_bank_line(v_t) x where x.kind = p_kind and x.id = p_id and not x.cash) then raise exception 'That payment is not on the list any more.' using errcode = 'no_data_found'; end if;
  insert into public.paid_line_ok (tenant_id, kind, ref_id, reason, by_id, by_name) values (v_t, p_kind, p_id, left(btrim(p_reason), 200), auth.uid(), coalesce(v_me, 'Admin')) on conflict do nothing;
  return 'Taken off the list.';
end $$;

-- bank lines this payment may be: same direction and money, near the date, with enough left on them
create or replace function public.paid_line_candidates(p_kind text, p_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public._paid_line_gate(); x record;
begin
  select * into x from public._paid_no_bank_line(v_t) y where y.kind = p_kind and y.id = p_id;
  if not found then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('txn_id', q.txn_id, 'date', q.date, 'amount', q.amount, 'left', q.l, 'payee', q.payee, 'description', q.description, 'reference', q.reference, 'currency', q.currency, 'same', q.same) order by q.same desc, q.party desc, q.gap, q.date)
    from (select t.*, f.l, abs(t.date - x.paid_on) gap, abs(f.l - x.amount) <= 1 same, public._payer_is(t.payee, t.description, x.party) party
            from public.zoho_bank_txns t cross join lateral (select public._bank_txn_left(v_t, t.txn_id) l) f
           where t.tenant_id = v_t and t.removed_at is null and t.direction = case when p_kind = 'receipt' then 'in' else 'out' end and coalesce(nullif(t.currency, ''), 'INR') = x.currency
             and t.date between x.paid_on - 30 and x.paid_on + 30 and f.l >= x.amount - 1
           order by same desc, party desc, gap limit 30) q), '[]'::jsonb);
end $$;

-- ties a payment that is already recorded to its bank line. No second payment is made.
create or replace function public.paid_line_match(p_kind text, p_id uuid, p_txn text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._paid_line_gate(); x record; t public.zoho_bank_txns; v_amt numeric; v_me text; v_ff uuid; v_bk uuid;
begin
  select * into x from public._paid_no_bank_line(v_t) y where y.kind = p_kind and y.id = p_id and not y.cash;
  if not found then raise exception 'That payment is not on the list any more.' using errcode = 'no_data_found'; end if;
  v_amt := x.amount;
  if public._bank_txn_left(v_t, p_txn) between v_amt - 1 and v_amt then v_amt := public._bank_txn_left(v_t, p_txn); end if; -- a rupee of rounding
  t := public._bank_take(p_txn, v_amt);
  if t.direction <> (case when p_kind = 'receipt' then 'in' else 'out' end) then raise exception '%', case when p_kind = 'receipt' then 'Pick money received.' else 'Pick a payment made.' end using errcode = 'restrict_violation'; end if;
  if coalesce(nullif(t.currency, ''), 'INR') <> x.currency then raise exception 'The bank line is in % and the payment is in %.', t.currency, x.currency using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_kind = 'receipt' then
    select i.ff_shipment_id, case when i.ff_shipment_id is null then i.booking_id end into v_ff, v_bk from public.invoices i where i.id = x.invoice_id;
    insert into public.bank_txn_links (tenant_id, txn_id, direction, kind, amount, booking_id, nv_booking_id, invoice_id, receipt_id, doc_no, party, note, created_by_name, paid_before)
    values (v_t, t.txn_id, 'in', 'receipt', v_amt, v_ff, v_bk, x.invoice_id, p_id, x.number, x.party, 'The payment was recorded before', coalesce(v_me, 'Admin'), true);
  else
    select v.ff_shipment_id, case when v.ff_shipment_id is null then v.booking_id end into v_ff, v_bk from public.vendor_bills v where v.id = x.invoice_id;
    insert into public.bank_txn_links (tenant_id, txn_id, direction, kind, amount, booking_id, nv_booking_id, bill_source, bill_ref, purchase_payment_id, doc_no, party, note, created_by_name, paid_before)
    values (v_t, t.txn_id, 'out', 'bill', v_amt, v_ff, v_bk, 'erp', x.invoice_id::text, case when p_kind = 'purchase' then p_id end, x.number, x.party, 'The payment was recorded before', coalesce(v_me, 'Admin'), true);
  end if;
  return jsonb_build_object('left', public._bank_txn_left(v_t, t.txn_id));
end $$;
revoke all on function public._paid_bank_connected(uuid), public._paid_no_bank_line(uuid), public._paid_line_gate(), public.paid_no_bank_line(), public.paid_no_bank_state(), public.paid_line_right(text, uuid, text, boolean), public.paid_line_candidates(text, uuid), public.paid_line_match(text, uuid, text) from public, anon, authenticated;
grant execute on function public.paid_no_bank_line(), public.paid_no_bank_state(), public.paid_line_right(text, uuid, text, boolean), public.paid_line_candidates(text, uuid), public.paid_line_match(text, uuid, text) to authenticated;

select pg_temp.swap(3666, 'public.bank_unlink(uuid,text)', $a$if k.receipt_id is not null and exists$a$, $b$if k.receipt_id is not null and not k.paid_before and exists$b$);
select pg_temp.swap(3666, 'public.bank_match_state(date)', $a$'note', k.note, 'by'$a$, $b$'note', k.note, 'paid_before', k.paid_before, 'by'$b$);

insert into public._functions_before (migration, signature, body) values (3666, '(done)', 'select 1');
notify pgrst, 'reload schema';
