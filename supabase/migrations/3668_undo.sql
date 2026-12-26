-- Undo 3668 (after 3669): no more lines are written; the lines already written stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3668 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3668;
do $t$ declare t text; begin
  foreach t in array array['vendor_bills', 'vendor_bill_lines', 'purchase_payments', 'bank_txn_links', 'paid_line_ok', 'soa_rebate_invoices', 'sales_purchase_docs', 'sales_purchase_links', 'agent_statement_payments',
    'zoho_bank_matches', 'zoho_bills', 'ff_line_paid'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_history', t);
  end loop;
end $t$;
drop function if exists public.money_history_line();
notify pgrst, 'reload schema';
