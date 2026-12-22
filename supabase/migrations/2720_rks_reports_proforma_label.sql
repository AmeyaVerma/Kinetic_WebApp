-- 2720 (Siddharth, 22 Dec 2026): "change the Draft to Proforma" wherever outstanding invoices are shown. The three payment reports
-- (rks_invoice_report, rks_receipts_report, rks_pay_gaps) named a proforma 'Draft'; they now name it 'Proforma'. Nothing else changes.
do $$
declare f text; v text; n text;
begin
  foreach f in array array['public.rks_invoice_report(boolean)', 'public.rks_receipts_report(boolean)', 'public.rks_pay_gaps(boolean)'] loop
    v := pg_get_functiondef(f::regprocedure);
    n := replace(v, 'doc_kind = ''Proforma'' then ''Draft'' else', 'doc_kind = ''Proforma'' then ''Proforma'' else');
    if n = v then raise exception '2720: % not matched', f; end if;
    execute n;
  end loop;
end $$;
notify pgrst, 'reload schema';
