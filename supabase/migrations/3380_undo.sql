-- Undo 3380: tasks, notices and Pass to as they were.
drop trigger if exists zz_tell_next_invoice on public.invoices;
drop trigger if exists zz_tell_next_receipt on public.invoice_receipts;
drop trigger if exists zz_tell_next_new_invoice on public.invoices;
drop trigger if exists zz_tell_next_line_doc on public.sales_purchase_docs;
do $c$ begin
  if to_regclass('public.rks_credit_note_yes') is not null then drop trigger if exists zz_tell_next_credit on public.rks_credit_note_yes; end if;
  if to_regclass('public.do_credit_yes') is not null then drop trigger if exists zz_tell_next_credit on public.do_credit_yes; end if;
end $c$;
drop trigger if exists zz_tell_next_bank on public.bank_txn_links;
drop trigger if exists zz_tell_next_bill on public.zoho_books_docs;
drop trigger if exists zz_tell_next_mark on public.ff_line_paid;
drop trigger if exists zz_tell_next_tick on public.ff_lifecycle_ticks;
do $u$ declare r record; begin for r in select body from public._functions_before where migration = 3380 loop execute r.body; end loop; end $u$;
delete from public._functions_before where migration = 3380;
drop function if exists public.rks_my_passes();
drop function if exists public.tg_tell_next_move();
drop function if exists public._tell_next_move(uuid);
drop function if exists public.rks_line_paid_set(uuid, date, boolean);
drop function if exists public._line_paid_on(uuid);
drop function if exists public._work_person(uuid, text);
drop table if exists public.ff_told;
-- ff_line_paid is kept: it may hold marks people made
