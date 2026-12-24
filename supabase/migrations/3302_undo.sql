-- Undo 3302: no checks on a payment as it is recorded.
drop trigger if exists ac_check_receipt on public.invoice_receipts;
drop function if exists public.check_receipt();
drop function if exists public.pay_with_reason(text, jsonb, text);
drop function if exists public.bank_line_for_utr(text, date);
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.bank_match_many(text,jsonb)', $b$      exception when others then declare v_h text; begin get stacked diagnostics v_h = pg_exception_hint; -- 3302: the screen asks for the reason
        raise exception 'Nothing was saved. %: %', coalesce(v_no, 'An invoice'), sqlerrm using errcode = 'restrict_violation', hint = coalesce(v_h, ''); end; end;$b$, $a$      exception when others then raise exception 'Nothing was saved. %: %', coalesce(v_no, 'An invoice'), sqlerrm using errcode = 'restrict_violation'; end;$a$],
    array['public.bank_record_receipt(text,uuid,numeric,date,text,text,numeric,text,text,text)', $b$  perform set_config('app.bank_match', '', true); perform set_config('app.bank_txn', '', true);$b$, $a$  perform set_config('app.bank_match', '', true);$a$],
    array['public.bank_record_receipt(text,uuid,numeric,date,text,text,numeric,text,text,text)', $b$  perform set_config('app.bank_txn', t.txn_id, true); -- 3302: check_receipt compares the payer
  perform set_config('app.bank_match', '1', true);$b$, $a$  perform set_config('app.bank_match', '1', true);$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if position(e[2] in d) = 0 then raise exception 'undo 3302: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
drop function if exists public._bank_line_receipts(uuid, text);
drop function if exists public._bank_line_of_utr(uuid, text, date);
drop function if exists public._utr_on_line(text, text, text);
drop function if exists public._payer_is(text, text, text);
drop function if exists public._tds_fits(numeric, numeric, numeric, numeric, numeric);
CREATE OR REPLACE FUNCTION public._invoice_settled(p_inv uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO 'public'
AS $function$
  select coalesce(sum(amount + tds_amount), 0) from public.invoice_receipts where invoice_id = p_inv and voided_at is null
$function$;
-- the columns round_off and check_reason stay. An invoice settled with a round-off keeps its Paid mark; only its balance shows those paise again.
