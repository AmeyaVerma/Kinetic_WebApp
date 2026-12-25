-- 1531 (change 10 follow-up, 19 Dec 2026): KYC in the Docs missing list follows change 5 exactly.
-- Change 5 lets a running booking (made before the KYC block was switched on, or under an Admin override) keep its invoices
-- (guard_kyc_invoice -> ff_kyc_running). 1530 held KYC on the party gate alone, so a running booking's tax invoice was held when change 5
-- would allow it. Now KYC joins "missing" only when the party is blocked AND the booking is not a running one; otherwise it stays a grey note.
do $do$
declare v_def text; v_old text := 'if g.blocked then v_kyc := v_lbl; else v_note := v_lbl; end if;';
begin
  select pg_get_functiondef('public._ff_docs_missing(uuid, uuid)'::regprocedure) into v_def;
  if position('ff_kyc_running(p_ff)' in v_def) > 0 then return; end if;
  if position(v_old in v_def) = 0 then raise exception '1531: _ff_docs_missing no longer has the 1530 KYC line'; end if;
  execute replace(v_def, v_old, 'if g.blocked and not public.ff_kyc_running(p_ff) then v_kyc := v_lbl; else v_note := v_lbl; end if;');
end $do$;
revoke execute on function public._ff_docs_missing(uuid, uuid) from public, anon, authenticated;
