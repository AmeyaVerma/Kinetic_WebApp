-- Undo 2720: the payment reports name a proforma 'Draft' again.
do $$
declare f text; v text;
begin
  foreach f in array array['public.rks_invoice_report(boolean)', 'public.rks_receipts_report(boolean)', 'public.rks_pay_gaps(boolean)'] loop
    v := pg_get_functiondef(f::regprocedure);
    execute replace(v, 'doc_kind = ''Proforma'' then ''Proforma'' else', 'doc_kind = ''Proforma'' then ''Draft'' else');
  end loop;
end $$;
notify pgrst, 'reload schema';
