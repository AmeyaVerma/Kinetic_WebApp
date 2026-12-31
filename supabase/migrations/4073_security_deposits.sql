-- 4073 (kr/140, siddharth, 31 Dec 2026: "customers might sometime put in security deposit agaisnt a booking, please put an option to use a IN transcation as a security deposit for a customer and their
-- booking, this should show in their customer profile / no DO can be released without customer security deposit in kinetic erp / This security deposit can then be adjusted to an invoice or given back,
-- also show a list of security deposits still with us after empty return for kinetic").
-- 1. security_deposits + security_deposit_moves (RKS, Kinetic): money of a customer kept for one booking, and what became of it (used on an invoice, given back). It is not a payment and not income:
--    no ledger, statement or outstanding counts it. Only what is used on an invoice becomes a payment, through the usual payment rules. Never edited: voided with a reason.
-- 2. A line of the bank feed can be the deposit (money in) or its return (money out): bank_txn_links kinds deposit, deposit_back.
-- 3. Kinetic: no DO of an import, NVOCC or freight, without a deposit on the booking. Nobody can pass it, an Admin neither. A DO that went out already stays.
-- 4. Fedrex has its own deposits (3908); a deposit can now name its job order.
-- After 4072. Undo: 4073_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $once$ begin
  if exists (select 1 from public._functions_before where migration = 4073) then raise exception '4073 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4067) then raise exception 'Run 4067 first. Nothing was changed.'; end if;
end $once$;
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '% is not as expected (% times) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4073, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create table public.security_deposits (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), dep_no text not null, party_id uuid not null references public.parties(id),
  ff_shipment_id uuid references public.ff_shipments(id), booking_id uuid references public.bookings(id), received_on date not null, amount numeric(14,2) not null check (amount > 0),
  mode text not null check (mode in ('Bank transfer', 'Cheque', 'Cash', 'UPI', 'Other')), reference text not null, link_id uuid references public.bank_txn_links(id), proof_path text, proof_name text, note text,
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(), voided_at timestamptz, voided_by_name text, void_reason text,
  unique (tenant_id, dep_no), check ((ff_shipment_id is null) <> (booking_id is null))
);
create index security_deposits_party on public.security_deposits (party_id);
create index security_deposits_ff on public.security_deposits (ff_shipment_id) where ff_shipment_id is not null;
create index security_deposits_booking on public.security_deposits (booking_id) where booking_id is not null;
create index security_deposits_link on public.security_deposits (link_id) where link_id is not null;
create table public.security_deposit_moves (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), deposit_id uuid not null references public.security_deposits(id), kind text not null check (kind in ('invoice', 'returned')),
  amount numeric(14,2) not null check (amount > 0), moved_on date not null, receipt_id uuid references public.invoice_receipts(id), mode text, reference text, link_id uuid references public.bank_txn_links(id), proof_path text, proof_name text, note text,
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(), voided_at timestamptz, voided_by_name text, void_reason text, check ((kind = 'invoice') = (receipt_id is not null))
);
create index security_deposit_moves_deposit on public.security_deposit_moves (deposit_id);
create unique index security_deposit_moves_receipt on public.security_deposit_moves (receipt_id) where receipt_id is not null;
create index security_deposit_moves_link on public.security_deposit_moves (link_id) where link_id is not null;
comment on table public.security_deposits is 'Security deposit of a customer for one booking. Not a payment and not income. Read and written only by the security_deposit functions. 4073.';
alter table public.security_deposits enable row level security;
alter table public.security_deposit_moves enable row level security;
revoke all on public.security_deposits, public.security_deposit_moves from public, anon, authenticated;
create trigger security_deposits_audit after insert or update or delete on public.security_deposits for each row execute function public.audit_row_change();
create trigger security_deposit_moves_audit after insert or update or delete on public.security_deposit_moves for each row execute function public.audit_row_change();

alter table public.bank_txn_links drop constraint bank_txn_links_kind_check,
  add constraint bank_txn_links_kind_check check (kind = any (array['receipt', 'booking', 'bill', 'salary', 'purchase', 'refund', 'deposit', 'deposit_back'])),
  add constraint bank_txn_links_deposit_check check (kind not in ('deposit', 'deposit_back') or direction = case kind when 'deposit' then 'in' else 'out' end);

-- what is still with us: a payment taken off its invoice gives its part back by itself
create function public._deposit_left(p_id uuid) returns numeric language sql stable security definer set search_path = '' as $f$
  select case when d.voided_at is not null then 0 else d.amount - coalesce((select sum(m.amount) from public.security_deposit_moves m left join public.invoice_receipts r on r.id = m.receipt_id
           where m.deposit_id = d.id and m.voided_at is null and r.voided_at is null), 0) end from public.security_deposits d where d.id = p_id
$f$;
-- may this person: see = payments received, see; in = record a payment; out = record or pay
create function public._deposit_may(p_what text) returns boolean language sql stable security definer set search_path = '' as $f$
  select coalesce(auth.uid() is not null and public.is_staff() and not public._portal_fenced() and public._rks_pay_rules(public.auth_tenant_id())
    and case p_what when 'see' then public.acc_gate('acc.receipts.view', public.can_write_accounts()) when 'in' then public.acc_gate('acc.receipts.use', public.can_write_accounts())
             else public.acc_gate('acc.receipts.use', public.can_write_accounts()) or public.acc_gate('acc.payables.pay.use', false) end, false)
$f$;
-- is the deposit of this booking in? Yes while we hold one, and for a DO that is out already
create function public._deposit_ok(p_ff uuid, p_booking uuid) returns boolean language sql stable security definer set search_path = '' as $f$
  select exists (select 1 from public.security_deposits d where (d.ff_shipment_id = p_ff or d.booking_id = p_booking) and d.voided_at is null and public._deposit_left(d.id) > 0.005)
      or exists (select 1 from public.ff_shipments s where s.id = p_ff and s.do_issued) or exists (select 1 from public.kl_delivery_orders k where k.booking_id = p_booking and k.voided_at is null)
$f$;
-- the day the last box came back empty; null while one is out, or where no box is entered
create function public._deposit_empty_on(p_ff uuid, p_booking uuid) returns date language sql stable security definer set search_path = '' as $f$
  select case when p_booking is not null then (select case when count(*) > 0 and count(*) = count(e.d) then max(e.d) end from public.bookings b cross join lateral public._kl_box_clock(b.id) c
                      cross join lateral (select coalesce(c.clock_end, public._kl_box_date(b.id, c.container_id, c.container_no, 'empty_return')) d) e where b.id = p_booking and b.direction = 'Import')
              else (select case when count(*) > 0 and count(*) = count(coalesce(c.empty_dropoff_on, c.empty_return_on)) then max(coalesce(c.empty_dropoff_on, c.empty_return_on)) end
                      from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id where s.id = p_ff and s.booking_type = 'Import') end
$f$;
-- ties a bank line to a deposit or its return, never more than is left of the line
create function public._deposit_link(p_txn text, p_amount numeric, p_kind text, p_no text, p_booking text, p_party text, p_me text) returns public.bank_txn_links language plpgsql security definer set search_path = '' as $f$
declare t public.zoho_bank_txns; k public.bank_txn_links;
begin
  t := public._bank_take(p_txn, p_amount);
  if t.direction <> (case p_kind when 'deposit' then 'in' else 'out' end) then raise exception '%', case p_kind when 'deposit' then 'A deposit comes from money in.' else 'A deposit is given back with money out.' end using errcode = 'restrict_violation'; end if;
  if coalesce(nullif(t.currency, ''), 'INR') <> 'INR' then raise exception 'A security deposit is kept in rupees. This bank line is in %.', t.currency using errcode = 'restrict_violation'; end if;
  insert into public.bank_txn_links (tenant_id, txn_id, direction, kind, amount, doc_no, party, note, created_by_name) values (t.tenant_id, t.txn_id, t.direction, p_kind, p_amount, p_no || ' for ' || p_booking, p_party, null, p_me) returning * into k;
  return k;
end $f$;
revoke all on function public._deposit_left(uuid), public._deposit_may(text), public._deposit_ok(uuid, uuid), public._deposit_empty_on(uuid, uuid), public._deposit_link(text, numeric, text, text, text, text, text) from public, anon, authenticated;

create function public.security_deposit_add(p_ff uuid, p_booking uuid, p_party uuid, p_on date, p_amount numeric, p_mode text, p_reference text, p_txn text, p_proof_path text, p_proof_name text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $f$
declare v_t uuid := public.auth_tenant_id(); v_ref text; v_party uuid; v_name text; v_me text; v_no text; v_id uuid; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_on date := p_on; v_mode text := p_mode; v_utr text := nullif(btrim(coalesce(p_reference, '')), '');
        v_txn text := nullif(p_txn, ''); v_amt numeric := round(coalesce(p_amount, 0), 2); k public.bank_txn_links; t public.zoho_bank_txns; v_fy text; v_twin text;
begin
  if not public._deposit_may('in') then raise exception 'Only someone who records payments received can record a security deposit.' using errcode = 'insufficient_privilege'; end if;
  if (p_ff is null) = (p_booking is null) then raise exception 'Pick the booking this deposit is for.' using errcode = 'restrict_violation'; end if;
  if p_ff is not null then select s.ref, coalesce(public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text)) into v_ref, v_party from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t and s.deleted_at is null and coalesce(s.workflow_status, '') <> 'Cancelled';
  else select b.booking_ref, public.try_uuid(b.booking_party_id) into v_ref, v_party from public.bookings b where b.id = p_booking and b.tenant_id = v_t and b.module = 'nvocc' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false); end if;
  if v_ref is null then raise exception 'That booking was not found, or it is cancelled.' using errcode = 'no_data_found'; end if;
  select coalesce(p.merged_into, p.id) into v_party from public.parties p where p.id = coalesce(p_party, v_party) and p.tenant_id = v_t;
  if v_party is null then raise exception 'Pick the customer who paid the deposit.' using errcode = 'restrict_violation'; end if;
  select coalesce(nullif(p.display_name, ''), p.legal_name) into v_name from public.parties p where p.id = v_party;
  if v_amt <= 0 then raise exception 'Enter the amount of the deposit.' using errcode = 'restrict_violation'; end if;
  if v_txn is null and v_utr is not null and coalesce(v_mode, '') <> 'Cash' and public.bank_match_can() then v_txn := public._bank_line_of_utr(v_t, v_utr, v_on); end if; -- a typed UTR that is in the bank feed is that line
  if v_txn is not null then
    select x.* into t from public.zoho_bank_txns x where x.tenant_id = v_t and x.txn_id = v_txn and x.removed_at is null;
    if t.txn_id is not null then
      v_on := t.date; v_mode := 'Bank transfer'; v_utr := coalesce(nullif(btrim(t.reference), ''), v_utr, left(btrim(t.description), 60), t.txn_id);
      if exists (select 1 from public._bank_line_receipts(v_t, v_txn) r where r.by_hand) then raise exception 'This money is already recorded as a payment on %. Void that payment first if it is the deposit.', (select string_agg(r.doc_no, ', ') from public._bank_line_receipts(v_t, v_txn) r where r.by_hand) using errcode = 'restrict_violation'; end if;
    end if;
  end if;
  if v_on is null or v_on > v_today then raise exception 'Enter the day the money came in (not in the future).' using errcode = 'restrict_violation'; end if;
  if coalesce(v_mode, '') not in ('Bank transfer', 'Cheque', 'Cash', 'UPI', 'Other') then raise exception 'Choose how it was paid.' using errcode = 'restrict_violation'; end if;
  if v_utr is null then raise exception 'Enter the UTR or cheque number (for cash, the receipt number).' using errcode = 'restrict_violation'; end if;
  if p_proof_path is not null and (split_part(p_proof_path, '/', 1) <> v_t::text or split_part(p_proof_path, '/', 2) <> 'receipts') then raise exception 'The proof file is not in the receipts folder.' using errcode = 'restrict_violation'; end if;
  if v_txn is null and p_proof_path is null then raise exception 'Upload the payment advice, or pick the bank line the money came in on.' using errcode = 'restrict_violation'; end if;
  if v_mode = 'Cash' and v_amt >= public._cash_limit(v_t) then raise exception '₹% or more cannot be taken in cash.', public._inr_words(public._cash_limit(v_t)) using errcode = 'restrict_violation'; end if;
  v_fy := case when extract(month from v_today) >= 4 then to_char(v_today, 'YY') || to_char(v_today + interval '1 year', 'YY') else to_char(v_today - interval '1 year', 'YY') || to_char(v_today, 'YY') end;
  perform pg_advisory_xact_lock(hashtext('deposit:' || v_t::text));
  select d.dep_no into v_twin from public.security_deposits d where d.tenant_id = v_t and d.voided_at is null and d.mode = v_mode and public._bank_norm(d.reference) = public._bank_norm(v_utr) and (d.ff_shipment_id = p_ff or d.booking_id = p_booking) limit 1;
  if v_twin is not null then raise exception 'The deposit with reference % is already saved on % as %.', v_utr, v_ref, v_twin using errcode = 'restrict_violation'; end if;
  select 'SD' || v_fy || '-' || lpad((coalesce(max(split_part(d.dep_no, '-', 2)::int), 0) + 1)::text, 4, '0') into v_no from public.security_deposits d where d.tenant_id = v_t and d.dep_no like 'SD' || v_fy || '-%';
  select coalesce(nullif(btrim(name), ''), 'Finance') into v_me from public.profiles where id = auth.uid();
  if v_txn is not null then k := public._deposit_link(v_txn, v_amt, 'deposit', v_no, v_ref, v_name, v_me); end if;
  insert into public.security_deposits (tenant_id, dep_no, party_id, ff_shipment_id, booking_id, received_on, amount, mode, reference, link_id, proof_path, proof_name, note, created_by_name)
  values (v_t, v_no, v_party, p_ff, p_booking, v_on, v_amt, v_mode, v_utr, k.id, p_proof_path, p_proof_name, nullif(left(btrim(coalesce(p_note, '')), 300), ''), v_me) returning id into v_id;
  return jsonb_build_object('id', v_id, 'no', v_no, 'booking', v_ref, 'party', v_name);
end $f$;

-- the open invoices of the customer a deposit can go on, those of its own booking first
create function public.security_deposit_invoices(p_deposit uuid) returns jsonb language sql stable security definer set search_path = '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'no', x.no, 'kind', x.doc_kind, 'date', x.invoice_date, 'booking', x.bk, 'own', x.own, 'currency', x.cur, 'balance', x.bal, 'rate', x.rate) order by x.own desc, x.invoice_date, x.no), '[]'::jsonb) from (
    select i.id, coalesce(nullif(i.erp_ref, ''), i.invoice_no) no, i.doc_kind, i.invoice_date, coalesce(s.ref, b.booking_ref) bk, coalesce(i.ff_shipment_id = d.ff_shipment_id or i.booking_id = d.booking_id, false) own, coalesce(nullif(i.currency, ''), 'INR') cur, round(public._invoice_balance(i.id), 2) bal,
           case when coalesce(i.grand_total, 0) = 0 then 1 else coalesce(i.total_inr, i.grand_total * case when coalesce(nullif(i.currency, ''), 'INR') = 'INR' then 1 else coalesce(nullif(i.fx_rate, 0), 1) end) / i.grand_total end rate
      from public.security_deposits d join public.parties p on p.tenant_id = d.tenant_id and coalesce(p.merged_into, p.id) = (select coalesce(q.merged_into, q.id) from public.parties q where q.id = d.party_id) join public.invoices i on i.party_id = p.id and i.tenant_id = d.tenant_id
      left join public.ff_shipments s on s.id = i.ff_shipment_id left join public.bookings b on b.id = i.booking_id
     where d.id = p_deposit and d.tenant_id = public.auth_tenant_id() and public._deposit_may('in') and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null
       and (i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') or i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void'))
       and coalesce(i.status, '') <> 'Paid' and public._invoice_balance(i.id) > 0.005) x
$f$;

create function public.security_deposit_apply(p_deposit uuid, p_invoice uuid, p_amount numeric) returns jsonb language plpgsql security definer set search_path = '' as $f$
declare d public.security_deposits; x jsonb; v_inr numeric; v_left numeric; v_res jsonb; v_me text; v_on date; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public._deposit_may('in') then raise exception 'Only someone who records payments received can use a deposit on an invoice.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.security_deposits where id = p_deposit and tenant_id = public.auth_tenant_id() for update;
  if not found or d.voided_at is not null then raise exception 'That security deposit does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount to use.' using errcode = 'restrict_violation'; end if;
  select j into x from jsonb_array_elements(public.security_deposit_invoices(d.id)) j where j ->> 'id' = p_invoice::text;
  if x is null then raise exception 'Pick an open invoice of this customer.' using errcode = 'restrict_violation'; end if;
  v_inr := round(p_amount * (x ->> 'rate')::numeric, 2); v_left := public._deposit_left(d.id);
  if v_inr > v_left + (case when x ->> 'currency' = 'INR' then 0.005 else 0.5 end) then raise exception 'Only ₹% is left of %.', public._inr_words(v_left), d.dep_no using errcode = 'restrict_violation'; end if;
  v_on := case when x ->> 'kind' = 'Proforma' then v_today else greatest(v_today, d.received_on) end;
  perform set_config('app.advance_apply', '1', true); perform set_config('app.bank_match', '1', true); -- the deposit is the proof
  v_res := public.record_receipt(p_invoice, v_on, p_amount, 'Other', 'Security deposit ' || d.dep_no, 0, null, d.proof_path, d.proof_name, 'From security deposit ' || d.dep_no || ', received ' || to_char(d.received_on, 'DD Mon YYYY'));
  perform set_config('app.advance_apply', '', true); perform set_config('app.bank_match', '', true);
  select coalesce(nullif(btrim(name), ''), 'Finance') into v_me from public.profiles where id = auth.uid();
  insert into public.security_deposit_moves (tenant_id, deposit_id, kind, amount, moved_on, receipt_id, created_by_name) values (d.tenant_id, d.id, 'invoice', least(v_inr, v_left), v_on, (v_res ->> 'receipt')::uuid, v_me);
  return jsonb_build_object('left', public._deposit_left(d.id), 'invoice', x ->> 'no', 'balance', v_res -> 'balance');
end $f$;

create function public.security_deposit_return(p_deposit uuid, p_on date, p_amount numeric, p_mode text, p_reference text, p_txn text, p_proof_path text, p_proof_name text, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $f$
declare d public.security_deposits; v_left numeric; v_me text; v_on date := p_on; v_mode text := p_mode; v_utr text := nullif(btrim(coalesce(p_reference, '')), ''); v_amt numeric := round(coalesce(p_amount, 0), 2); k public.bank_txn_links; t public.zoho_bank_txns; v_ref text; v_name text;
begin
  if not public._deposit_may('out') then raise exception 'Only someone who records payments can give a deposit back.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.security_deposits where id = p_deposit and tenant_id = public.auth_tenant_id() for update;
  if not found or d.voided_at is not null then raise exception 'That security deposit does not exist.' using errcode = 'no_data_found'; end if;
  v_left := public._deposit_left(d.id);
  if v_amt <= 0 then raise exception 'Enter the amount given back.' using errcode = 'restrict_violation'; end if;
  if v_amt > v_left + 0.005 then raise exception 'Only ₹% is left of %.', public._inr_words(v_left), d.dep_no using errcode = 'restrict_violation'; end if;
  select coalesce((select s.ref from public.ff_shipments s where s.id = d.ff_shipment_id), (select b.booking_ref from public.bookings b where b.id = d.booking_id)), (select coalesce(nullif(p.display_name, ''), p.legal_name) from public.parties p where p.id = d.party_id) into v_ref, v_name;
  select coalesce(nullif(btrim(name), ''), 'Finance') into v_me from public.profiles where id = auth.uid();
  if nullif(p_txn, '') is not null then
    k := public._deposit_link(p_txn, v_amt, 'deposit_back', d.dep_no, v_ref, v_name, v_me);
    select x.* into t from public.zoho_bank_txns x where x.tenant_id = d.tenant_id and x.txn_id = k.txn_id;
    v_on := t.date; v_mode := 'Bank transfer'; v_utr := coalesce(nullif(btrim(t.reference), ''), v_utr, left(btrim(t.description), 60), t.txn_id);
  end if;
  if v_on is null or v_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Enter the day it was given back (not in the future).' using errcode = 'restrict_violation'; end if;
  if v_on < d.received_on then raise exception 'It cannot be given back before it came in (%).', to_char(d.received_on, 'DD Mon YYYY') using errcode = 'restrict_violation'; end if;
  if coalesce(v_mode, '') not in ('Bank transfer', 'Cheque', 'Cash', 'UPI', 'Other') then raise exception 'Choose how it was given back.' using errcode = 'restrict_violation'; end if;
  if v_utr is null then raise exception 'Enter the UTR or cheque number.' using errcode = 'restrict_violation'; end if;
  if p_proof_path is not null and (split_part(p_proof_path, '/', 1) <> d.tenant_id::text or split_part(p_proof_path, '/', 2) <> 'receipts') then raise exception 'The proof file is not in the receipts folder.' using errcode = 'restrict_violation'; end if;
  insert into public.security_deposit_moves (tenant_id, deposit_id, kind, amount, moved_on, mode, reference, link_id, proof_path, proof_name, note, created_by_name)
  values (d.tenant_id, d.id, 'returned', v_amt, v_on, v_mode, v_utr, k.id, p_proof_path, p_proof_name, nullif(left(btrim(coalesce(p_note, '')), 300), ''), v_me);
  return jsonb_build_object('left', public._deposit_left(d.id));
end $f$;

-- takes back a deposit (p_move null) or one use or return of it. A use on an invoice voids that payment, under the usual rule for voiding
create function public.security_deposit_void(p_deposit uuid, p_move uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $f$
declare d public.security_deposits; m public.security_deposit_moves; v_me text; v_why text := left(btrim(coalesce(p_reason, '')), 200); v_link uuid;
begin
  if not public._deposit_may('in') then raise exception 'Only someone who records payments received can void this.' using errcode = 'insufficient_privilege'; end if;
  if length(v_why) < 3 then raise exception 'Give a reason.' using errcode = 'restrict_violation'; end if;
  select * into d from public.security_deposits where id = p_deposit and tenant_id = public.auth_tenant_id() for update;
  if not found or d.voided_at is not null then raise exception 'That security deposit does not exist.' using errcode = 'no_data_found'; end if;
  select coalesce(nullif(btrim(name), ''), 'Finance') into v_me from public.profiles where id = auth.uid();
  if p_move is not null then
    select * into m from public.security_deposit_moves where id = p_move and deposit_id = d.id and voided_at is null for update;
    if not found then raise exception 'That entry does not exist or is voided already.' using errcode = 'no_data_found'; end if;
    if m.receipt_id is not null and exists (select 1 from public.invoice_receipts r where r.id = m.receipt_id and r.voided_at is null) then perform public.void_receipt(m.receipt_id, v_why); end if;
    update public.security_deposit_moves set voided_at = now(), voided_by_name = v_me, void_reason = v_why where id = m.id;
    v_link := m.link_id;
  else
    if public._deposit_left(d.id) < d.amount - 0.005 then raise exception 'Part of % is used on an invoice or given back. Void that first.', d.dep_no using errcode = 'restrict_violation'; end if;
    update public.security_deposits set voided_at = now(), voided_by_name = v_me, void_reason = v_why where id = d.id;
    v_link := d.link_id;
  end if;
  if v_link is not null then
    perform set_config('app.deposit', '1', true);
    update public.bank_txn_links set removed_at = now(), removed_by_name = v_me, remove_reason = v_why where id = v_link and removed_at is null;
    perform set_config('app.deposit', '', true);
  end if;
  return jsonb_build_object('left', public._deposit_left(d.id));
end $f$;

-- the bank match of a deposit goes only with the deposit; an invoice put back never takes more than the deposit holds
create function public.guard_deposit_link() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if old.kind in ('deposit', 'deposit_back') and old.removed_at is null and new.removed_at is not null and coalesce(current_setting('app.deposit', true), '') <> '1' then
    raise exception 'This is security deposit %. Void it under Security deposits, and the bank line is free again.', old.doc_no using errcode = 'restrict_violation'; end if;
  return new;
end $f$;
create trigger a_deposit_link before update of removed_at on public.bank_txn_links for each row execute function public.guard_deposit_link();
create function public.guard_deposit_receipt() returns trigger language plpgsql security definer set search_path = '' as $f$
declare v text;
begin
  select d.dep_no into v from public.security_deposit_moves m join public.security_deposits d on d.id = m.deposit_id where m.receipt_id = new.id and (m.voided_at is not null or d.voided_at is not null or public._deposit_left(d.id) < -0.5);
  if v is not null then raise exception 'Security deposit % has since been used elsewhere or given back, so this payment cannot be put back. Undo that first.', v using errcode = 'restrict_violation'; end if;
  return null;
end $f$;
create trigger zz_deposit_receipt after update of voided_at on public.invoice_receipts for each row when (old.voided_at is not null and new.voided_at is null) execute function public.guard_deposit_receipt();
revoke all on function public.guard_deposit_link(), public.guard_deposit_receipt() from public, anon, authenticated;

-- every deposit, of one customer or of one booking
create function public.security_deposits_list(p_party uuid default null, p_ff uuid default null, p_booking uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public._deposit_may('see') then return null; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'no', d.dep_no, 'party_id', p.id, 'party', coalesce(nullif(p.display_name, ''), p.legal_name), 'party_code', p.code, 'ff_id', d.ff_shipment_id, 'booking_id', d.booking_id, 'booking', coalesce(s.ref, b.booking_ref),
      'on', d.received_on, 'amount', d.amount, 'left', public._deposit_left(d.id), 'mode', d.mode, 'reference', d.reference, 'bank', d.link_id is not null, 'proof', d.proof_path, 'note', d.note, 'by', d.created_by_name, 'voided_at', d.voided_at, 'void_reason', d.void_reason,
      'empty_on', public._deposit_empty_on(d.ff_shipment_id, d.booking_id), 'do_out', coalesce(s.do_issued, false) or exists (select 1 from public.kl_delivery_orders o where o.booking_id = d.booking_id and o.voided_at is null),
      'moves', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'amount', m.amount, 'on', m.moved_on, 'reference', coalesce(m.reference, nullif(i.erp_ref, ''), i.invoice_no), 'mode', m.mode, 'proof', m.proof_path, 'note', m.note, 'by', m.created_by_name, 'off', m.voided_at is not null or r.voided_at is not null) order by m.created_at)
                 from public.security_deposit_moves m left join public.invoice_receipts r on r.id = m.receipt_id left join public.invoices i on i.id = r.invoice_id where m.deposit_id = d.id), '[]'::jsonb)) order by d.received_on desc, d.dep_no desc)
    from public.security_deposits d join public.parties p0 on p0.id = d.party_id join public.parties p on p.id = coalesce(p0.merged_into, p0.id) left join public.ff_shipments s on s.id = d.ff_shipment_id left join public.bookings b on b.id = d.booking_id
   where d.tenant_id = v_t and (p_party is null or p.id = (select coalesce(q.merged_into, q.id) from public.parties q where q.id = p_party)) and (p_ff is null or d.ff_shipment_id = p_ff) and (p_booking is null or d.booking_id = p_booking)), '[]'::jsonb);
end $f$;

-- bookings to put a deposit on, by number, BL or customer; with a customer and nothing typed: that customer's bookings
create function public.security_deposit_bookings(p_q text, p_party uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare v_t uuid := public.auth_tenant_id(); q text := public._bank_norm(p_q);
begin
  if not public._deposit_may('in') or (length(coalesce(q, '')) < 3 and p_party is null) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(to_jsonb(z) - 'at' order by z.at desc) from (select * from (
    select s.id ff_id, null::uuid booking_id, s.ref booking, s.booking_type direction, coalesce(public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text)) party_id, s.customer_name party, s.hbl_no hbl, s.created_at at
      from public.ff_shipments s where s.tenant_id = v_t and s.deleted_at is null and coalesce(s.workflow_status, '') <> 'Cancelled'
    union all
    select null, b.id, b.booking_ref, b.direction, public.try_uuid(b.booking_party_id), b.booking_party_name, b.hbl_no, b.created_at from public.bookings b where b.tenant_id = v_t and b.module = 'nvocc' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)) y
    where (p_party is null or (select coalesce(a.merged_into, a.id) from public.parties a where a.id = y.party_id) = (select coalesce(a.merged_into, a.id) from public.parties a where a.id = p_party))
      and (length(coalesce(q, '')) < 3 or public._bank_norm(y.booking) like '%' || q || '%' or public._bank_norm(y.hbl) like '%' || q || '%' or public._bank_norm(y.party) like '%' || q || '%') order by y.at desc limit 20) z), '[]'::jsonb);
end $f$;
revoke all on function public.security_deposit_add(uuid, uuid, uuid, date, numeric, text, text, text, text, text, text), public.security_deposit_invoices(uuid), public.security_deposit_apply(uuid, uuid, numeric), public.security_deposit_return(uuid, date, numeric, text, text, text, text, text, text),
  public.security_deposit_void(uuid, uuid, text), public.security_deposits_list(uuid, uuid, uuid), public.security_deposit_bookings(text, uuid) from public, anon;
grant execute on function public.security_deposit_add(uuid, uuid, uuid, date, numeric, text, text, text, text, text, text), public.security_deposit_invoices(uuid), public.security_deposit_apply(uuid, uuid, numeric), public.security_deposit_return(uuid, date, numeric, text, text, text, text, text, text),
  public.security_deposit_void(uuid, uuid, text), public.security_deposits_list(uuid, uuid, uuid), public.security_deposit_bookings(text, uuid) to authenticated;

-- a payment that came out of a deposit: it needs no bank line of its own, and with its invoice deleted it goes back to the deposit, never into a second credit
select pg_temp.swap('public._paid_no_bank_line(uuid)', 'and not exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id)', 'and not exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id) and not exists (select 1 from public.security_deposit_moves u where u.receipt_id = r.id)');
select pg_temp.swap('public.rks_admin_delete_invoice(uuid,text,text,boolean)', 'exists (select 1 from public.party_advance_uses u where u.receipt_id = x.id) as from_adv', '(exists (select 1 from public.party_advance_uses u where u.receipt_id = x.id) or exists (select 1 from public.security_deposit_moves u where u.receipt_id = x.id)) as from_adv');
select pg_temp.swap('public.rks_invoice_delete_preview(uuid)', '''from_advance'', exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id)', '''from_advance'', exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id) or exists (select 1 from public.security_deposit_moves u where u.receipt_id = r.id)');

-- Kinetic: the DO waits for the deposit
select pg_temp.swap('public._kl_release_rows(uuid)', '    union all -- 3823: detention', $n$    union all -- 4073: the customer's security deposit
    select 8, 'deposit', 'paper', false, true, z.ok, 'Security deposit', case when z.ok then 'Received.' else 'The customer''s security deposit for this booking is not in yet. Accounts record it under Invoicing, or from the bank line.' end, null, '{}'
      from b cross join lateral (select public._deposit_ok(null, b.id) ok) z where b.imp
    union all -- 3823: detention$n$);
select pg_temp.swap('public._kl_release_text(uuid,text)', $o$key <> 'bond'$o$, $n$key not in ('bond', 'deposit')$n$);
select pg_temp.swap('public._kl_do_problem_portal(uuid)', $o$case when bool_or(key = 'bond') then 'The consignee''s factory bond for this year is needed.' end,$o$, $n$case when bool_or(key = 'bond') then 'The consignee''s factory bond for this year is needed.' end, case when bool_or(key = 'deposit') then 'The security deposit for this booking is needed.' end,$n$);
select pg_temp.swap('public._kl_do_problem_portal(uuid)', $o$key not in ('hbl', 'bond')$o$, $n$key not in ('hbl', 'bond', 'deposit')$n$);
select pg_temp.swap('public._kl_agent_release(uuid)', $o$r.key in ('line_do', 'bond')$o$, $n$r.key in ('line_do', 'bond', 'deposit')$n$);
select pg_temp.swap('public._rks_do_block_reason(uuid)', $o$  elsif 'prepaid' = any (m) then v := v || $o$, $n$    if exists (select 1 from public.ff_shipments s where s.id = p_ff and s.booking_type = 'Import') and not public._deposit_ok(p_ff, null) then -- 4073
      v := v || 'The customer''s security deposit for this booking is not in yet. Accounts record it under Invoicing, or from the bank line.'::text;
    end if;
  elsif 'prepaid' = any (m) then v := v || $n$);

-- Fedrex: a deposit can name its job order
alter table public.cfs_advances add column job_order_id uuid references public.cfs_job_orders(id);
create index cfs_advances_job_order on public.cfs_advances (job_order_id) where job_order_id is not null;
select pg_temp.swap('public.cfs_advance_before()', $o$  if new.received_on > v_today then raise$o$, $n$  if new.job_order_id is not null and not exists (select 1 from public.cfs_job_orders j where j.id = new.job_order_id and j.tenant_id = new.tenant_id and (j.customer_id = new.customer_id or j.customer_id is null and j.customer_name = new.customer_name)) then -- 4073
    raise exception 'That job order is not of this customer.'; end if;
  if new.received_on > v_today then raise$n$);

insert into public._functions_before (migration, signature, body) values (4073, '(done)', 'select 1');
notify pgrst, 'reload schema';
