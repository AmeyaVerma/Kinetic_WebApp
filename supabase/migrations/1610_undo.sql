-- Undo 1610: drops the two report reads and takes the RKS paid-first check out of create_tax_invoice.
-- No data is lost: receipts, UTRs and payment advice files are in invoice_receipts and stay.
begin;
do $$
declare d text; i int; j int; k text := '  -- 1610: RKS, the draft must be paid';
begin
  d := pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure);
  i := position(k in d);
  if i = 0 then raise notice '1610 undo: create_tax_invoice has no 1610 check'; return; end if;
  j := position('  select * into cs from public.company_settings' in d);
  if j <= i then raise exception '1610 undo: create_tax_invoice text not as expected; nothing changed'; end if;
  execute left(d, i - 1) || substr(d, j);
end $$;
drop function if exists public.rks_invoice_report(boolean);
drop function if exists public.rks_booking_pay_status(uuid[]);
commit;
