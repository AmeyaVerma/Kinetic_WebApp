-- Undo 3304: Zoho copies are listed beside ERP invoices with the same number again (undo 3304 before 3302).
drop function if exists public.zoho_open_but_paid();
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.zoho_ingest_check(uuid,jsonb,text,text)', $b$do not match Zoho. The list is on the Finance page.', '/finance')$b$, $a$do not match Zoho. Open the Zoho check on the Home page.', '/')$a$],
    array['public._fin_core_fin_open_receivables(text,date)', $b$sum(r.amount + coalesce(r.tds_amount, 0) + coalesce(r.round_off, 0))$b$, $a$sum(r.amount + coalesce(r.tds_amount, 0))$a$],
    array['public.rks_invoice_report(boolean)', $b$coalesce(r.cash, 0) - coalesce(r.tds, 0) - coalesce(r.ro, 0), 2)$b$, $a$coalesce(r.cash, 0) - coalesce(r.tds, 0), 2)$a$],
    array['public.rks_invoice_report(boolean)', $b$coalesce(sum(x.tds_amount), 0) as tds, coalesce(sum(x.round_off), 0) as ro$b$, $a$coalesce(sum(x.tds_amount), 0) as tds$a$],
    array['public.fin_staff_ar(text,date,date)', $b$greatest(round(e.tot - e.cash - e.tdsv - e.ro, 2), 0)$b$, $a$greatest(round(e.tot - e.cash - e.tdsv, 2), 0)$a$],
    array['public.fin_staff_ar(text,date,date)', $b$coalesce(rc.tds, 0) as tdsv, coalesce(rc.ro, 0) as ro,$b$, $a$coalesce(rc.tds, 0) as tdsv,$a$],
    array['public.fin_staff_ar(text,date,date)', $b$coalesce(sum(x.tds_amount), 0) as tds, coalesce(sum(x.round_off), 0) as ro$b$, $a$coalesce(sum(x.tds_amount), 0) as tds$a$],
    array['public.fin_staff_ar(text,date,date)', $b$and i.deleted_at is null and (i.zoho_invoice_id = d.zoho_id
                         or (i.type = 'AR' and i.locked_at is not null and coalesce(i.status, '') not in ('Cancelled', 'Void') and trim(d.number) <> '' and upper(trim(d.number)) = upper(trim(coalesce(nullif(i.erp_ref, ''), i.invoice_no))))))$b$, $a$and i.zoho_invoice_id = d.zoho_id and i.deleted_at is null)$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if position(e[2] in d) = 0 then raise exception 'undo 3304: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
