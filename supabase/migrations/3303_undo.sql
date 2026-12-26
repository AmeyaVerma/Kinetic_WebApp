-- Undo 3303: linking to Zoho sets Zoho synced again (undo 3303 before 3302).
drop function if exists public.zoho_link_existing(uuid);
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.zoho_note_failure(uuid,text)', $b$if public.auth_role() not in ('admin', 'finance') and not public.acc_gate('acc.zoho.use', false) then$b$, $a$if public.auth_role() not in ('admin', 'finance') then$a$],
    array['public.void_receipt(uuid,text)', $b$and (status = 'Paid' or (paid_at is not null and coalesce(status, '') not in ('Cancelled', 'Void'))) and doc_kind in ('Tax Invoice', 'Debit Note') and exists$b$, $a$and status = 'Paid' and doc_kind = 'Tax Invoice' and exists$a$],
    array['public.void_receipt(uuid,text)', $b$set paid_at = null, status = case when status = 'Zoho synced' or zoho_invoice_id is not null then 'Zoho synced' else 'Approved' end, paid_amount$b$, $a$set paid_at = null, status = 'Approved', paid_amount$a$],
    array['public.record_zoho_push(uuid,text,text,text,text)', $b$status = case when status = 'Paid' then 'Paid' else 'Zoho synced' end, zoho_synced_at$b$, $a$status = 'Zoho synced', zoho_synced_at$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if position(e[2] in d) = 0 then raise exception 'undo 3303: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
