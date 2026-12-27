-- A second run stops here and changes nothing; 3908_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3908 and signature = '(done)') then raise exception '3908 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3908 (Sandesh's answers, 27 Dec 2026: customers keep a deposit or an advance with Fedrex):
--  1. cfs_advances: money a customer pays before there is an invoice (advance or deposit), and money given back (refund, of one of those). Never edited: voided with a reason;
--  2. a payment on an invoice can come out of an advance of the same customer (cfs_receipts.advance_id): no bank line and no advice, those stand on the advance;
--     The customer of such an invoice cannot change, and a cancelled invoice gives its part back;
--  3. a bank line can carry payments, advances and refunds together, never more than its amount;
--  4. two customers made one: the advances go along; a customer with an advance is not deleted from the master.
insert into public._functions_before (migration, signature, body)
select 3908, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.cfs_receipt_before()', 'public.cfs_bank_link()', 'public.cfs_bank_free(text)', 'public._cfs_bank_from_zoho(uuid)', 'public.cfs_invoice_paid_guard()', 'public.cfs_master_uses(text, uuid)', 'public.cfs_master_merge(text, uuid, uuid)']) x;

create table public.cfs_advances (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), adv_no text not null, kind text not null check (kind in ('advance', 'deposit', 'refund')),
  of_id uuid references public.cfs_advances(id), customer_id uuid not null references public.cfs_customers(id), customer_name text not null, received_on date not null,
  mode text not null default 'NEFT/RTGS' check (mode in ('NEFT/RTGS', 'IMPS', 'UPI', 'Cheque', 'DD', 'Cash', 'Other')), reference text not null, amount numeric not null check (amount > 0),
  bank_txn_id uuid references public.cfs_bank_txns(id), advice_path text, note text, voided_at timestamptz, void_reason text, created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(),
  unique (tenant_id, adv_no), check ((kind = 'refund') = (of_id is not null))
);
create index cfs_advances_customer on public.cfs_advances (tenant_id, customer_id);
create index cfs_advances_of on public.cfs_advances (of_id) where of_id is not null;
create index cfs_advances_bank on public.cfs_advances (bank_txn_id) where bank_txn_id is not null;
select public.cfs_wire_any('cfs_advances', 'cfs.invoices.use', array['cfs.invoices.view', 'cfs.bank.view']);

alter table public.cfs_receipts add column advance_id uuid references public.cfs_advances(id);
create index cfs_receipts_advance on public.cfs_receipts (advance_id) where advance_id is not null;
alter table public.cfs_receipts drop constraint cfs_receipts_mode_check, add constraint cfs_receipts_mode_check check (mode in ('NEFT/RTGS', 'IMPS', 'UPI', 'Cheque', 'DD', 'Cash', 'Other', 'Advance'));

-- what is left of an advance: less what invoices took and what was given back; a cancelled invoice gives its part back by itself
create function public._cfs_advance_left(p_id uuid) returns numeric language sql stable security definer set search_path to 'public' as $f$
  select a.amount - coalesce((select sum(r.amount) from public.cfs_receipts r join public.cfs_invoices i on i.id = r.invoice_id where r.advance_id = a.id and r.voided_at is null and i.status <> 'cancelled'), 0)
                  - coalesce((select sum(b.amount) from public.cfs_advances b where b.of_id = a.id and b.voided_at is null), 0)
    from public.cfs_advances a where a.id = p_id and a.kind <> 'refund' and a.voided_at is null
$f$;
revoke all on function public._cfs_advance_left(uuid) from public, anon, authenticated;

create function public.cfs_advance_before() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare p public.cfs_advances; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_left numeric; v_series text; v_words text;
begin
  if tg_op = 'UPDATE' then
    if coalesce(current_setting('cfs.merge', true), '') = '1' then return new; end if; -- only cfs_master_merge
    if (to_jsonb(new) - array['voided_at', 'void_reason']) <> (to_jsonb(old) - array['voided_at', 'void_reason']) then raise exception 'This is never edited: void it with a reason and record it again.'; end if;
    if old.voided_at is not null then raise exception 'This is voided already.'; end if;
    if new.voided_at is null then raise exception 'Nothing to change.'; end if;
    if coalesce(btrim(new.void_reason), '') = '' then raise exception 'A reason is needed to void it.'; end if;
    if old.kind <> 'refund' and public._cfs_advance_left(old.id) < old.amount then raise exception 'Part of % is used on an invoice or given back. Void that first.', old.adv_no; end if;
    return new;
  end if;
  v_words := case new.kind when 'refund' then 'refund' else new.kind end;
  if new.kind = 'refund' then
    select * into p from public.cfs_advances where id = new.of_id and tenant_id = new.tenant_id and kind <> 'refund' for update;
    if not found or p.voided_at is not null then raise exception 'Pick the advance or deposit that is given back.'; end if;
    v_left := public._cfs_advance_left(p.id);
    if new.amount > v_left + 0.005 then raise exception 'Only % is left of %.', to_char(v_left, 'FM999999999990.00'), p.adv_no; end if;
    if new.received_on < p.received_on then raise exception 'The refund cannot be before the day the money came in (%).', to_char(p.received_on, 'DD/MM/YYYY'); end if;
    new.customer_id := p.customer_id;
  end if;
  select name into new.customer_name from public.cfs_customers where id = new.customer_id and tenant_id = new.tenant_id;
  if not found then raise exception 'Pick the customer from the customer master.'; end if;
  if new.received_on > v_today then raise exception 'The date cannot be in the future.'; end if;
  new.reference := btrim(coalesce(new.reference, '')); if new.reference = '' then raise exception 'Type the UTR, cheque or DD number (cash: the receipt number).'; end if;
  if new.kind <> 'refund' and new.bank_txn_id is null and coalesce(new.advice_path, '') = '' and new.mode <> 'Cash' then raise exception 'Attach the payment advice, or pick the bank line the money came in on.'; end if;
  v_series := case when new.kind = 'refund' then 'FRF/' else 'FAD/' end || case when extract(month from v_today) >= 4 then to_char(v_today, 'YY') || '-' || to_char(v_today + interval '1 year', 'YY')
                   else to_char(v_today - interval '1 year', 'YY') || '-' || to_char(v_today, 'YY') end || '/';
  perform pg_advisory_xact_lock(hashtext(new.tenant_id::text || v_series));
  select v_series || lpad((coalesce(max(split_part(adv_no, '/', 3)::int), 0) + 1)::text, 4, '0') into new.adv_no from public.cfs_advances where tenant_id = new.tenant_id and adv_no like v_series || '%';
  new.voided_at := null; new.void_reason := null; new.note := nullif(btrim(new.note), '');
  new.created_at := now(); new.created_by := auth.uid(); new.created_by_name := coalesce((select name from public.profiles where id = auth.uid()), new.created_by_name);
  return new;
end $f$;
revoke all on function public.cfs_advance_before() from public, anon, authenticated;
create trigger cfs_advance_before before insert or update on public.cfs_advances for each row execute function public.cfs_advance_before();
create trigger cfs_advances_bank after insert or update on public.cfs_advances for each row execute function public.cfs_bank_link();

-- what every advance still holds; with an invoice: only those of its customer that still hold something
create function public.cfs_advances_left(p_invoice uuid default null) returns table(id uuid, adv_no text, kind text, received_on date, amount numeric, left_amount numeric) language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id();
begin
  if not (coalesce(public.cfs_ok(t, 'cfs.invoices.view'), false) or coalesce(public.cfs_ok(t, 'cfs.bank.view'), false)) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return query select a.id, a.adv_no, a.kind, a.received_on, a.amount, public._cfs_advance_left(a.id) from public.cfs_advances a
    where a.tenant_id = t and a.kind <> 'refund' and a.voided_at is null
      and (p_invoice is null or (a.customer_id = (select i.customer_id from public.cfs_invoices i where i.id = p_invoice and i.tenant_id = t) and public._cfs_advance_left(a.id) >= 0.5))
    order by a.received_on, a.adv_no;
end $f$;
revoke all on function public.cfs_advances_left(uuid) from public, anon; grant execute on function public.cfs_advances_left(uuid) to authenticated;

do $x$ declare e text[]; d text; begin
  foreach e slice 1 in array array[
    array['public.cfs_receipt_before()', $a$v_due numeric;$a$, $b$v_due numeric; a public.cfs_advances; v_left numeric;$b$],
    array['public.cfs_receipt_before()', $a$  if coalesce(btrim(new.reference), '') = '' then$a$, $b$  -- 3908: paid out of an advance or deposit of the same customer
  if new.advance_id is not null then
    select * into a from public.cfs_advances where id = new.advance_id and tenant_id = new.tenant_id and kind <> 'refund' for update;
    if not found or a.voided_at is not null then raise exception 'That advance is not there or is voided.'; end if;
    if a.customer_id is distinct from i.customer_id then raise exception '% belongs to %, not to the customer of this invoice.', a.adv_no, a.customer_name; end if;
    if new.received_on < a.received_on then raise exception 'The advance came in on %. It cannot be used before that day.', to_char(a.received_on, 'DD/MM/YYYY'); end if;
    v_left := public._cfs_advance_left(a.id);
    if new.amount <= 0 or new.amount > v_left + 0.005 then raise exception 'Only % is left of %.', to_char(v_left, 'FM999999999990.00'), a.adv_no; end if;
    new.mode := 'Advance'; new.reference := a.adv_no; new.bank_txn_id := null;
  elsif new.mode = 'Advance' then raise exception 'Pick the advance this is paid from.';
  end if;
  if coalesce(btrim(new.reference), '') = '' then$b$],
    array['public.cfs_receipt_before()', $a$  if new.bank_txn_id is null and coalesce($a$, $b$  if new.advance_id is null and new.bank_txn_id is null and coalesce($b$],
    array['public.cfs_bank_link()', $a$  if v_in > b.credit$a$, $b$  select v_in + coalesce(sum(amount) filter (where kind <> 'refund'), 0), v_out + coalesce(sum(amount) filter (where kind = 'refund'), 0) into v_in, v_out from public.cfs_advances where bank_txn_id = b.id and voided_at is null;
  if v_in > b.credit$b$],
    array['public.cfs_bank_free(text)', $a$then coalesce((select sum(r.amount) from public.cfs_receipts r where r.bank_txn_id = b.id and r.voided_at is null), 0)$a$,
      $b$then coalesce((select sum(r.amount) from public.cfs_receipts r where r.bank_txn_id = b.id and r.voided_at is null), 0) + coalesce((select sum(r.amount) from public.cfs_advances r where r.bank_txn_id = b.id and r.voided_at is null and r.kind <> 'refund'), 0)$b$],
    array['public.cfs_bank_free(text)', $a$else coalesce((select sum(r.amount) from public.cfs_bill_payments r where r.bank_txn_id = b.id and r.voided_at is null), 0)$a$,
      $b$else coalesce((select sum(r.amount) from public.cfs_bill_payments r where r.bank_txn_id = b.id and r.voided_at is null), 0) + coalesce((select sum(r.amount) from public.cfs_advances r where r.bank_txn_id = b.id and r.voided_at is null and r.kind = 'refund'), 0)$b$],
    array['public._cfs_bank_from_zoho(uuid)', $a$ or exists (select 1 from public.cfs_bill_payments r where r.bank_txn_id = c.id)$a$, $b$ or exists (select 1 from public.cfs_bill_payments r where r.bank_txn_id = c.id) or exists (select 1 from public.cfs_advances r where r.bank_txn_id = c.id)$b$],
    array['public._cfs_bank_from_zoho(uuid)', $a$ and not exists (select 1 from public.cfs_bill_payments r where r.bank_txn_id = b.id)$a$, $b$ and not exists (select 1 from public.cfs_bill_payments r where r.bank_txn_id = b.id) and not exists (select 1 from public.cfs_advances r where r.bank_txn_id = b.id)$b$],
    array['public.cfs_invoice_paid_guard()', $a$begin
$a$, $b$begin
  if new.customer_id is distinct from old.customer_id and coalesce(current_setting('cfs.merge', true), '') <> '1' and exists (select 1 from public.cfs_receipts r where r.invoice_id = old.id and r.voided_at is null and r.advance_id is not null) then
    raise exception 'This is paid from an advance of its customer, so the customer cannot change. Void the payment first.' using errcode = 'check_violation';
  end if;
$b$],
    array['public.cfs_master_uses(text, uuid)', $a$select id from public.cfs_tariffs where customer_id = p_id)$a$, $b$select id from public.cfs_tariffs where customer_id = p_id union all select id from public.cfs_advances where customer_id = p_id)$b$],
    array['public.cfs_master_merge(text, uuid, uuid)', $a$    perform set_config('cfs.inv_rpc', '1', true);
$a$, $b$    perform set_config('cfs.merge', '1', true);
    update public.cfs_advances set customer_id = p_keep, customer_name = (select name from public.cfs_customers where id = p_keep) where customer_id = p_drop and tenant_id = t; get diagnostics k = row_count; n := n + k;
    perform set_config('cfs.inv_rpc', '1', true);
$b$],
    array['public.cfs_master_merge(text, uuid, uuid)', $a$    perform set_config('cfs.inv_rpc', '', true);
$a$, $b$    perform set_config('cfs.inv_rpc', '', true); perform set_config('cfs.merge', '', true);
$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3908: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (3908, '(done)', 'select 1');
notify pgrst, 'reload schema';
