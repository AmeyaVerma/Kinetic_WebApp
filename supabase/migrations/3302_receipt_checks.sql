-- 3302 (F5, F8, F9, F69, F135). Checks on every payment as it is recorded, whichever screen it comes from (one trigger on invoice_receipts):
--  F5   TDS must fit a real rate (0.1, 1, 2 or 10% of the taxable amount, plus one rupee of round-off). More needs an admin and a reason. RKS and Kinetic.
--  F69  a gap of up to one rupee settles the invoice even with no TDS; it is kept in round_off, never as TDS. RKS, INR only.
--  F8   the bank line's payer is not the invoice's customer: a reason is asked and kept (a sister company or a CHA may pay). RKS.
--  F9   a payment typed by hand: its UTR is looked up in the bank feed, and all payments on that transfer may not add up to more than the bank shows. Nothing
--       is linked by itself. RKS.
--  F135 a received date more than 60 days before the proforma needs an admin and a reason. RKS.
-- A refusal that a reason can pass carries the hint 'reason' or 'admin_reason'; the screen then asks, and calls pay_with_reason.

alter table public.invoice_receipts add column if not exists round_off numeric not null default 0;
alter table public.invoice_receipts add column if not exists check_reason text;
comment on column public.invoice_receipts.round_off is '3302: up to one rupee the customer paid short, given up to settle the invoice; not TDS';
comment on column public.invoice_receipts.check_reason is '3302: why this payment was accepted although the payer, the TDS or the date did not fit';

create or replace function public._invoice_settled(p_inv uuid) returns numeric language sql stable security definer cost 1000 set search_path to 'public' as $$
  select coalesce(sum(amount + tds_amount + round_off), 0) from public.invoice_receipts where invoice_id = p_inv and voided_at is null
$$;

-- is this typed UTR the one on that bank line? The bank hides the middle of it: RATNRXXXXXXXXXXXXXX514
create or replace function public._utr_on_line(p_ref text, p_reference text, p_description text) returns boolean language sql immutable set search_path to 'public' as $$
  with r as (select public._bank_norm(p_ref) v)
  select case when length(r.v) < 5 then false
    when r.v = public._bank_norm(p_reference) then true
    when length(r.v) < 10 then false
    else exists (select 1 from regexp_split_to_table(upper(coalesce(p_description, '')), '[^A-Z0-9]+') w,
                   lateral (select substring(w from '^(.*?)X{4,}') a, substring(w from 'X{4,}([A-Z0-9]*)$') b) m
                  where w = r.v or (length(w) = length(r.v) and m.a is not null and m.b is not null and length(m.a) + length(m.b) >= 6 and left(r.v, length(m.a)) = m.a and right(r.v, length(m.b)) = m.b))
  end from r
$$;
-- the one live line money in came on with this UTR, near that date; null when there is none or more than one
create or replace function public._bank_line_of_utr(p_tenant uuid, p_ref text, p_on date) returns text language sql stable security definer set search_path to 'public' as $$
  select case when count(*) = 1 then min(t.txn_id) end from public.zoho_bank_txns t
   where t.tenant_id = p_tenant and t.removed_at is null and t.direction = 'in' and t.date between p_on - 10 and p_on + 10 and public._utr_on_line(p_ref, t.reference, t.description)
$$;
-- payments on that line: matched to it, or typed by hand with its UTR
create or replace function public._bank_line_receipts(p_tenant uuid, p_txn text) returns table (receipt_id uuid, doc_no text, amount numeric, by_hand boolean) language sql stable security definer set search_path to 'public' as $$
  select r.id, coalesce(nullif(i.erp_ref, ''), i.invoice_no), r.amount, k.id is null
    from public.zoho_bank_txns t
    join public.invoice_receipts r on r.tenant_id = t.tenant_id and r.voided_at is null and r.amount > 0
    join public.invoices i on i.id = r.invoice_id
    left join public.bank_txn_links k on k.receipt_id = r.id and k.removed_at is null
   where t.tenant_id = p_tenant and t.txn_id = p_txn
     and (k.txn_id = t.txn_id or (k.id is null and r.mode <> 'Cash' and r.received_on between t.date - 10 and t.date + 10 and public._utr_on_line(r.reference, t.reference, t.description)))
$$;
-- does the bank line name this customer?
create or replace function public._payer_is(p_payee text, p_description text, p_party text) returns boolean language sql immutable set search_path to 'public' as $$
  select case when public._bank_norm(p_party) = '' then false
    when public._bank_name_key(p_party) is null then position(left(public._bank_norm(p_party), 8) in public._bank_norm(p_payee) || ' ' || public._bank_norm(p_description)) > 0
    else position(' ' || public._bank_name_key(p_party) || ' ' in ' ' || upper(regexp_replace(coalesce(p_payee, '') || ' ' || coalesce(p_description, ''), '[^A-Za-z]', ' ', 'g')) || ' ') > 0
      -- the bank sometimes writes the name with no spaces (WORLDCARGO)
      or (position(public._bank_name_key(p_party) in left(public._bank_norm(p_party), 8)) > 0 and position(left(public._bank_norm(p_party), 8) in public._bank_norm(p_payee) || ' ' || public._bank_norm(p_description)) > 0) end
$$;
-- TDS on this payment fits a real rate: on the whole invoice (with what was cut before), or on this payment's own share
create or replace function public._tds_fits(p_taxable numeric, p_total numeric, p_before numeric, p_cash numeric, p_tds numeric) returns boolean language sql immutable set search_path to 'public' as $$
  select exists (select 1 from unnest(array[0.1, 1, 2, 10]) x
    where abs(p_before + p_tds - p_taxable * x / 100) <= 1.005
       or (p_cash > 0 and p_total > 0 and abs(p_tds - p_taxable * (p_cash + p_tds) / p_total * x / 100) <= 1.005))
$$;
revoke all on function public._utr_on_line(text, text, text), public._bank_line_of_utr(uuid, text, date), public._bank_line_receipts(uuid, text), public._payer_is(text, text, text),
  public._tds_fits(numeric, numeric, numeric, numeric, numeric) from public, anon, authenticated;

create or replace function public.check_receipt() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; t public.zoho_bank_txns; v_why text := nullif(left(trim(coalesce(current_setting('app.pay_reason', true), '')), 200), ''); v_adm boolean := auth.uid() is null or public.is_admin();
        v_txn text := nullif(current_setting('app.bank_txn', true), ''); v_before numeric; v_gap numeric; v_total numeric; v_used numeric; v_n int; v_nos text; m constant text := 'FM99999999990.00';
        v_ask text := ''; v_need_adm boolean := false; -- everything that needs a reason is said at once, so one reason never covers something the person was not told
begin
  if not public._rks_pay_rules(new.tenant_id) then return new; end if;
  select * into i from public.invoices where id = new.invoice_id;
  v_total := coalesce(i.grand_total, i.total_inr, 0);
  if new.tds_amount > 0 and not coalesce(new.tds_auto, false) then
    select coalesce(sum(r.tds_amount), 0) into v_before from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null;
    if not public._tds_fits(coalesce(i.subtotal, 0), v_total, v_before, new.amount, new.tds_amount) then
      v_ask := format('TDS of %s does not fit 0.1%%, 1%%, 2%% or 10%% of the taxable amount (%s). ', to_char(v_before + new.tds_amount, m), to_char(coalesce(i.subtotal, 0), m)); v_need_adm := true;
    end if;
  end if;
  if public._rks_tenant(new.tenant_id) then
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
        if not public._payer_is(t.payee, t.description, i.party_name) then
          v_ask := v_ask || format('This money came from %s, but the invoice is for %s. Say why it is right (for example a sister company, or the CHA paid). ',
            coalesce(nullif(t.payee, ''), nullif(left(t.description, 80), ''), 'someone the bank does not name'), coalesce(i.party_name, 'another customer'));
        end if;
      end if;
    end if;
    if new.amount > 0 and coalesce(nullif(i.currency, ''), 'INR') = 'INR' then
      v_gap := round(v_total - public._invoice_settled(i.id) - new.amount - new.tds_amount, 2);
      if v_gap > 0.005 and v_gap <= 1 then new.round_off := v_gap; end if;
    end if;
  end if;
  if v_ask <> '' then
    if v_why is null or (v_need_adm and not v_adm) then
      raise exception '%', trim(v_ask) || case when v_need_adm and not v_adm then ' Only an admin can record it, with a reason.' else '' end
        using errcode = 'restrict_violation', hint = case when v_need_adm then 'admin_reason' else 'reason' end;
    end if;
    new.check_reason := v_why;
  end if;
  return new;
end $$;
revoke all on function public.check_receipt() from public, anon, authenticated;
drop trigger if exists ac_check_receipt on public.invoice_receipts;
create trigger ac_check_receipt before insert on public.invoice_receipts for each row execute function public.check_receipt();

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.bank_record_receipt(text,uuid,numeric,date,text,text,numeric,text,text,text)', $a$  perform set_config('app.bank_match', '1', true);$a$, $b$  perform set_config('app.bank_txn', t.txn_id, true); -- 3302: check_receipt compares the payer
  perform set_config('app.bank_match', '1', true);$b$],
    array['public.bank_record_receipt(text,uuid,numeric,date,text,text,numeric,text,text,text)', $a$  perform set_config('app.bank_match', '', true);$a$, $b$  perform set_config('app.bank_match', '', true); perform set_config('app.bank_txn', '', true);$b$],
    array['public.bank_match_many(text,jsonb)', $a$      exception when others then raise exception 'Nothing was saved. %: %', coalesce(v_no, 'An invoice'), sqlerrm using errcode = 'restrict_violation'; end;$a$,
          $b$      exception when others then declare v_h text; begin get stacked diagnostics v_h = pg_exception_hint; -- 3302: the screen asks for the reason
        raise exception 'Nothing was saved. %: %', coalesce(v_no, 'An invoice'), sqlerrm using errcode = 'restrict_violation', hint = coalesce(v_h, ''); end; end;$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3302: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- the same three ways to record a payment, with a reason the person typed
create or replace function public.pay_with_reason(p_call text, p_args jsonb, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r jsonb; a jsonb := coalesce(p_args, '{}'::jsonb);
begin
  if length(trim(coalesce(p_reason, ''))) < 4 then raise exception 'Type the reason.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.pay_reason', left(trim(p_reason), 200), true);
  if p_call = 'record_receipt' then
    r := public.record_receipt((a ->> 'p_invoice')::uuid, (a ->> 'p_on')::date, (a ->> 'p_amount')::numeric, a ->> 'p_mode', a ->> 'p_reference', (a ->> 'p_tds')::numeric, a ->> 'p_tds_cert', a ->> 'p_proof_path', a ->> 'p_proof_name', a ->> 'p_note');
  elsif p_call = 'bank_record_receipt' then
    r := public.bank_record_receipt(a ->> 'p_txn', (a ->> 'p_invoice')::uuid, (a ->> 'p_amount')::numeric, (a ->> 'p_on')::date, a ->> 'p_mode', a ->> 'p_reference', (a ->> 'p_tds')::numeric, a ->> 'p_proof_path', a ->> 'p_proof_name', a ->> 'p_note');
  elsif p_call = 'bank_match_many' then
    r := public.bank_match_many(a ->> 'p_txn', a -> 'p_items');
  else raise exception 'Unknown payment.' using errcode = 'invalid_parameter_value'; end if;
  perform set_config('app.pay_reason', '', true);
  return r;
end $$;
revoke all on function public.pay_with_reason(text, jsonb, text) from public, anon;
grant execute on function public.pay_with_reason(text, jsonb, text) to authenticated;

-- while a UTR is typed by hand: the bank line it is on, and what that transfer already paid. Says so only; links nothing.
create or replace function public.bank_line_for_utr(p_ref text, p_on date) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); t public.zoho_bank_txns; v_used numeric; v_nos jsonb;
begin
  if not public.bank_match_can() or not public.acc_gate('acc.receipts.use', public.can_write_accounts()) or not public._rks_tenant(v_t) then return null; end if;
  select * into t from public.zoho_bank_txns x where x.tenant_id = v_t and x.txn_id = public._bank_line_of_utr(v_t, p_ref, coalesce(p_on, current_date));
  if not found then return null; end if;
  select coalesce(sum(x.amount), 0), coalesce(jsonb_agg(x.doc_no order by x.doc_no), '[]') into v_used, v_nos from public._bank_line_receipts(v_t, t.txn_id) x;
  return jsonb_build_object('txn_id', t.txn_id, 'date', t.date, 'amount', t.amount, 'payee', coalesce(nullif(t.payee, ''), t.description), 'used', v_used, 'left', greatest(round(t.amount - v_used, 2), 0), 'on', v_nos);
end $$;
revoke all on function public.bank_line_for_utr(text, date) from public, anon;
grant execute on function public.bank_line_for_utr(text, date) to authenticated;
