-- 4031 · Credit and debit notes follow the invoice they are raised against (RKS and Kinetic, freight and NVOCC)
-- 1. save_invoice: a note is billed to the customer of its invoice. It took the booking's customer when somebody else had been billed.
-- 2. fin_staff_ar (Finance > Sales register): a credit note's "Before tax" and "Tax" are minus figures, like its total.
-- 3. guard_note_issue: the invoice is held while a credit note on it is issued, so notes issued at the same moment cannot together be more than the invoice.
-- Notes already issued are not changed. The website works before and after this file. Undo: 4031_undo.sql
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $once$ begin if exists (select 1 from public._functions_before where migration = 4031) then raise exception '4031 has already been run. Nothing was changed.'; end if; end $once$;
do $x$ declare r text[]; d text; begin
  foreach r slice 1 in array array[
    ['public.save_invoice(jsonb)',
     'v_party := coalesce(nullif(p ->> ''party_id'', '''')::uuid, agn.party_id);',
     'v_party := coalesce(agn.party_id, nullif(p ->> ''party_id'', '''')::uuid); -- 4031: a note goes to the customer of its invoice'],
    ['public.fin_staff_ar(text,date,date)',
     'e2.subtotal, e2.tax_total, round(e2.tot, 2)',
     'case when e2.doc_kind = ''Credit Note'' then -abs(e2.subtotal) else e2.subtotal end, case when e2.doc_kind = ''Credit Note'' then -abs(e2.tax_total) else e2.tax_total end, round(e2.tot, 2)'],
    ['public.guard_note_issue()',
     'if new.doc_kind = ''Credit Note'' and new.against_invoice_id is not null then',
     'if new.doc_kind = ''Credit Note'' and new.against_invoice_id is not null then
    perform 1 from public.invoices where id = new.against_invoice_id for no key update; -- 4031: one note at a time on an invoice']] loop
    d := pg_get_functiondef(r[1]::regprocedure);
    if (length(d) - length(replace(d, r[2], ''))) / length(r[2]) <> 1 then raise exception '4031: % has changed near: %', r[1], left(r[2], 50); end if;
    insert into public._functions_before (migration, signature, body) values (4031, r[1], d);
    execute replace(d, r[2], r[3]);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (4031, '(done)', 'select 1');
notify pgrst, 'reload schema';
