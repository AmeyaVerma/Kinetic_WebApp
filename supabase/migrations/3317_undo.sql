do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.override_release(uuid,uuid,text)', $b$then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if public.is_rks_tenant(public.auth_tenant_id()) and length(trim(p_reason)) < 10 then raise exception 'Write the reason in 10 letters or more.' using errcode = 'restrict_violation'; end if;$b$, $a$then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;$a$],
    array['public.ff_do_payment_guard()', $b$Give a reason of 10 letters or more to release it anyway.$b$, $a$Give a reason to release it anyway.$a$],
    array['public.ff_do_payment_guard()', $b$length(regexp_replace(trim(coalesce(new.note, '')), '^Released without full payment:\s*', '', 'i')) >= 10 then$b$, $a$length(trim(coalesce(new.note, ''))) >= 3 then$a$],
    array['public.kyc_override_grant(uuid,text)', $b$if length(btrim(coalesce(p_reason, ''))) < (case when public.is_rks_tenant(v_t) then 10 else 3 end) then raise exception 'Write the reason for allowing this party%', case when public.is_rks_tenant(v_t) then ' (10 letters or more).' else '.' end using$b$, $a$if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the reason for allowing this party.' using$a$],
    array['public.guard_gstin()', $b$  if v is null and nullif(btrim(coalesce(new.gstin, '')), '') is not null and (tg_op = 'INSERT' or new.gstin is distinct from old.gstin)
     and public.is_rks_tenant(new.tenant_id) and not public._gstin_ok(upper(btrim(new.gstin))) then
    v := 'This GSTIN has a typing mistake: its last character does not match the rest. Check it against the customer''s GST certificate.';
  end if;
  if v is not null then raise$b$, $a$  if v is not null then raise$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3317 undo: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
drop trigger if exists ab_rks_booking_values on public.ff_shipments;
drop function if exists public.guard_rks_booking_values();
drop function if exists public.set_voyage_dates_seen(uuid, date, date, date, jsonb);
