-- 4028 · Recording payments (kr/062, full test of 28 Dec)
-- 1. The same payment sent twice within 10 minutes (same invoice, reference, amount, day and mode) is refused, at all three companies. It happened when the line dropped and
--    the button was pressed again: a part payment was counted twice. The same reference on other invoices stays allowed; the screen says it beside the box.
--    Kinetic's question for a reason when a reference stands twice on one invoice (3738) is as it was.
-- 2. Kinetic NVOCC: the check before Create Tax Invoice names the missing papers too, by the same rule that refuses it. Before, the button looked ready and refused after "This cannot be undone".
-- No table, right or record changes. Undo: 4028_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4028 and signature = '(done)') then raise exception '4028 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
insert into public._functions_before (migration, signature, body) select 4028, s, pg_get_functiondef(('public.' || s)::regprocedure) from unnest(array['check_receipt()', 'rks_tax_invoice_check(uuid)', 'cfs_receipt_before()', 'cfs_bill_payment_before()']) s;
CREATE OR REPLACE FUNCTION public.check_receipt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i public.invoices%rowtype; t public.zoho_bank_txns; v_why text := nullif(left(trim(coalesce(current_setting('app.pay_reason', true), '')), 200), ''); v_adm boolean := auth.uid() is null or public.is_admin();
        v_txn text := nullif(current_setting('app.bank_txn', true), ''); v_before numeric; v_gap numeric; v_total numeric; v_used numeric; v_n int; v_nos text; m constant text := 'FM99999999990.00';
        v_ask text := ''; v_need_adm boolean := false; v_cash text; -- everything that needs a reason is said at once, so one reason never covers something the person was not told
begin
  if not public._rks_pay_rules(new.tenant_id) then return new; end if;
  select * into i from public.invoices where id = new.invoice_id;
  v_total := coalesce(i.grand_total, i.total_inr, 0);
  -- 4028: the same payment sent twice (the line dropped and the button was pressed again). A real second payment has its own reference, amount or day
  if tg_op = 'INSERT' and coalesce(btrim(new.reference), '') <> '' and coalesce(current_setting('app.advance_apply', true), '') <> '1' and exists (
       select 1 from public.invoice_receipts r where r.invoice_id = new.invoice_id and r.voided_at is null and r.created_at > now() - interval '10 minutes'
          and upper(btrim(r.reference)) = upper(btrim(new.reference)) and r.amount = new.amount and r.received_on = new.received_on and r.mode = new.mode) then
    raise exception 'This payment is already saved: %, reference %. It was not saved a second time.', to_char(new.amount, m), btrim(new.reference) using errcode = 'restrict_violation';
  end if;
  if new.amount > 0 and public.feature_on(new.tenant_id, 'cash_limit') then -- 3665: no reason and no Admin passes it
    if new.mode = 'Other' and coalesce(current_setting('app.advance_apply', true), '') <> '1' and public._says_cash(new.reference, new.note) then
      raise exception 'This says cash. Choose Cash as the way it was paid.' using errcode = 'restrict_violation';
    end if;
    if new.mode = 'Cash' then
      perform pg_advisory_xact_lock(hashtext('cash:' || new.tenant_id::text || coalesce(i.party_id::text, public._bank_norm(i.party_name)) || new.received_on::text)); -- two people at the same moment
      v_cash := public._cash_problem(new.tenant_id, i.id, i.party_id, i.party_name, new.amount * coalesce(nullif(i.fx_rate, 0), 1), new.received_on);
      if v_cash is not null then raise exception '%', v_cash using errcode = 'restrict_violation'; end if;
    end if;
  end if;
  if new.tds_amount > 0 and not coalesce(new.tds_auto, false) then
    select coalesce(sum(r.tds_amount), 0) into v_before from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null;
    if not public._tds_fits(coalesce(i.subtotal, 0), v_total, v_before, new.amount, new.tds_amount) then
      v_ask := format('TDS of %s does not fit 0.1%%, 1%%, 2%% or 10%% of the taxable amount (%s). ', to_char(v_before + new.tds_amount, m), to_char(coalesce(i.subtotal, 0), m)); v_need_adm := true;
    end if;
  end if;
  if public.feature_on(new.tenant_id, 'payment_checks') then -- 3664: Kinetic too
    if i.doc_kind = 'Proforma' and i.invoice_date is not null and new.received_on < i.invoice_date - 60 then
      v_ask := v_ask || format('The received date (%s) is more than 60 days before this proforma (%s). Check the date. ', to_char(new.received_on, 'DD Mon YYYY'), to_char(i.invoice_date, 'DD Mon YYYY')); v_need_adm := true;
    end if;
    if new.amount > 0 and (v_txn is not null or new.mode <> 'Cash') then
      select * into t from public.zoho_bank_txns x where x.tenant_id = new.tenant_id and x.txn_id = coalesce(v_txn, public._bank_line_of_utr(new.tenant_id, new.reference, new.received_on)) for update;
      if t.txn_id is not null then
        select coalesce(sum(x.amount), 0), count(*), string_agg(x.doc_no, ', ' order by x.doc_no) into v_used, v_n, v_nos from public._bank_line_receipts(new.tenant_id, t.txn_id) x;
        -- one rupee of rounding for each invoice on the transfer
        if v_n > 0 and v_used + new.amount > t.amount + v_n + 1 then
          raise exception 'The bank shows % for this transfer and % of it is already on %. Only % is left.', to_char(t.amount, m), to_char(v_used, m), v_nos, to_char(greatest(t.amount - v_used, 0), m) using errcode = 'restrict_violation';
        elsif v_n = 0 and new.amount > t.amount + 1 then
          raise exception 'The bank shows only % for this transfer.', to_char(t.amount, m) using errcode = 'restrict_violation';
        end if;
        if not public._payer_is(t.payee, t.description, i.party_name) and not public._payer_known(i.id, t.payee, t.description) then
          v_ask := v_ask || format('This money came from %s, but the invoice is for %s. Say why it is right (for example a sister company, or the CHA paid). ',
            coalesce(nullif(t.payee, ''), nullif(left(t.description, 80), ''), 'someone the bank does not name'), coalesce(i.party_name, 'another customer'));
        end if;
      end if;
    end if;
  end if;
  if tg_op = 'INSERT' and new.amount > 0 and public.kl_tenant(new.tenant_id) and public.feature_on(new.tenant_id, 'payment_checks') and new.mode <> 'Cash' and length(btrim(coalesce(new.reference, ''))) >= 4 -- 3738
     and exists (select 1 from public.invoice_receipts r where r.invoice_id = new.invoice_id and r.voided_at is null and upper(btrim(r.reference)) = upper(btrim(new.reference))) then
    v_ask := v_ask || format('A payment with the reference %s is on this invoice already. Say why it stands here twice. ', btrim(new.reference));
  end if;
  if new.amount > 0 and coalesce(nullif(i.currency, ''), 'INR') = 'INR' then -- 3520: Kinetic too
    v_gap := round(public._invoice_balance(i.id) - new.amount - new.tds_amount, 2); -- 3351
    if v_gap > 0.005 and v_gap <= 1 then new.round_off := v_gap; end if;
  end if;
  if v_ask <> '' then
    if v_why is null or (v_need_adm and not v_adm) then
      raise exception '%', trim(v_ask) || case when v_need_adm and not v_adm then ' Only an admin can record it, with a reason.' else '' end
        using errcode = 'restrict_violation', hint = case when v_need_adm then 'admin_reason' else 'reason' end;
    end if;
    new.check_reason := v_why;
  end if;
  return new;
end $function$;
CREATE OR REPLACE FUNCTION public.rks_tax_invoice_check(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i public.invoices%rowtype; v_docs jsonb; v_d text[] := '{}';
begin
  if auth.uid() is null or public.auth_role() in ('customer', 'agent') or not public.can_read_invoices() then return null; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public._rks_pay_rules(i.tenant_id) or i.type <> 'AR' then return null; end if;
  if coalesce(i.doc_kind, 'Proforma') = 'Proforma' and i.ff_shipment_id is not null then
    v_docs := public._ff_docs_missing(i.ff_shipment_id, i.party_id);
    if v_docs is not null and jsonb_typeof(v_docs -> 'missing') = 'array' then
      select coalesce(array_agg(x || ' pending'), '{}') into v_d from jsonb_array_elements_text(v_docs -> 'missing') x where x <> 'TDS letter'; -- 1532: 1611 asks for it as the TDS declaration
    end if;
  end if;
  if coalesce(i.doc_kind, 'Proforma') = 'Proforma' and i.ff_shipment_id is null and i.booking_id is not null and public.kl_tenant(i.tenant_id) then -- 4028: Kinetic NVOCC, the papers create_tax_invoice asks for
    v_docs := public._kl_docs_missing(i.booking_id, i.party_id);
    if v_docs is not null and jsonb_typeof(v_docs -> 'missing') = 'array' then
      select coalesce(array_agg(x || ' pending'), '{}') into v_d from jsonb_array_elements_text(v_docs -> 'missing') x;
    end if;
  end if;
  return jsonb_build_object(
    'missing', to_jsonb(public._rks_pay_missing(i.id)),
    'docs', to_jsonb(v_d),
    'balance', public._invoice_balance(i.id),
    'tds_cut', public._tds_job_cut(i.tenant_id, i.ff_shipment_id, i.booking_id),
    'letter_in', i.tds_letter is not null or public._tds_letter_in(i.tenant_id, i.ff_shipment_id, i.booking_id),
    'override', case when i.tax_override_at is null then null
                     else jsonb_build_object('at', i.tax_override_at, 'by', i.tax_override_by_name, 'reason', i.tax_override_reason) end);
end $function$;
-- Fedrex: small changes to the functions as they stand (3915 changed them on 30 Dec and already refuses a second bank payment with the same reference; this adds cash, and two presses waiting for each other)
do $fx$ declare e text[]; d text; begin
  foreach e slice 1 in array array[
    array['public.cfs_receipt_before()', $a$  if new.advance_id is null and new.bank_txn_id is null and coalesce(new.advice_path$a$, $b$  if new.advance_id is null and exists ( -- 4028: the same payment sent twice within minutes
       select 1 from public.cfs_receipts r where r.invoice_id = new.invoice_id and r.voided_at is null and r.created_at > now() - interval '10 minutes'
          and upper(btrim(r.reference)) = upper(btrim(new.reference)) and r.amount = new.amount and r.received_on = new.received_on and r.mode = new.mode) then
    raise exception 'This payment is already saved: %, reference %. It was not saved a second time.', to_char(new.amount, 'FM99999999990.00'), btrim(new.reference);
  end if;
  if new.advance_id is null and new.bank_txn_id is null and coalesce(new.advice_path$b$],
    array['public.cfs_bill_payment_before()', $a$    if not found then raise exception 'Bill not found.'; end if;$a$, $b$    if not found then raise exception 'Bill not found.'; end if;
    perform 1 from public.cfs_bills where id = new.bill_id for update; -- 4028: two presses wait for each other$b$],
    array['public.cfs_bill_payment_before()', $a$    select coalesce(sum(amount), 0) into v_paid$a$, $b$    if coalesce(btrim(new.reference), '') <> '' and coalesce(current_setting('cfs.bill_carry', true), '') <> '1' and exists ( -- 4028: the same payment sent twice within minutes
         select 1 from public.cfs_bill_payments r where r.bill_id = new.bill_id and r.voided_at is null and r.created_at > now() - interval '10 minutes'
            and upper(btrim(r.reference)) = upper(btrim(new.reference)) and r.amount = new.amount and r.paid_on = new.paid_on and r.mode = new.mode) then
      raise exception 'This payment is already saved: %, reference %. It was not saved a second time.', to_char(new.amount, 'FM99999999990.00'), btrim(new.reference);
    end if;
    select coalesce(sum(amount), 0) into v_paid$b$]] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if (length(d) - length(replace(d, e[2], ''))) / length(e[2]) <> 1 then raise exception '4028: % is not as expected. Nothing was changed.', e[1]; end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $fx$;
insert into public._functions_before (migration, signature, body) values (4028, '(done)', 'select 1');
notify pgrst, 'reload schema';
