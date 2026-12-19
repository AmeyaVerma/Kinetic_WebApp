-- Undo 2010 (bank matching). Payments that were recorded through a bank match stay as payments (voids and receipts are untouched);
-- only the links, the suggestions and the screens' doors go. The tax invoice gate goes back to asking a payment advice file for every payment.
begin;
drop trigger if exists bank_receipt_follow on public.invoice_receipts;
drop trigger if exists bank_receipt_follow_del on public.invoice_receipts;

-- the gate as it was before 2010 (live body on 19 Dec)
create or replace function public._rks_pay_missing(p_inv uuid) returns text[]
language plpgsql stable security definer set search_path to 'public' as $function$
declare i public.invoices%rowtype; m text[] := '{}'; v_cash int; v_noadv int; v_noref int;
begin
  select * into i from public.invoices where id = p_inv;
  if not found then return m; end if;
  select count(*) filter (where r.amount > 0),
         count(*) filter (where r.amount > 0 and coalesce(trim(r.proof_path), '') = ''),
         count(*) filter (where r.amount > 0 and coalesce(trim(r.reference), '') = '')
    into v_cash, v_noadv, v_noref
    from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null;
  if v_cash = 0 or public._invoice_balance(i.id) > 0.005 then m := m || 'Payment pending'::text; end if;
  if v_cash = 0 or v_noadv > 0 then m := m || 'Payment advice pending'::text; end if;
  if v_cash = 0 or v_noref > 0 then m := m || 'UTR pending'::text; end if;
  if public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id) then m := m || 'TDS declaration pending'::text; end if;
  return m;
end $function$;

drop function if exists public.bank_links_for_booking(uuid);
drop function if exists public.bank_booking_search(text);
drop function if exists public.bank_invoice_search(text, text);
drop function if exists public._bank_receipt_follow();
drop function if exists public.bank_unlink(uuid, text);
drop function if exists public.bank_link_booking(text, uuid, numeric, text, text, text);
drop function if exists public.bank_record_receipt(text, uuid, numeric, date, text, text, numeric, text, text, text);
drop function if exists public._bank_take(text, numeric);
drop function if exists public.bank_lines_for_invoice(uuid);
drop function if exists public.bank_match_state(date);
drop function if exists public._bank_suggest(uuid, text[], uuid, int, int);
drop function if exists public._bank_confidence(int);
drop function if exists public._bank_name_key(text);
drop function if exists public._bank_norm(text);
drop function if exists public._bank_txn_left(uuid, text);
drop table if exists public.bank_txn_links;
drop function if exists public.bank_match_can();
commit;
