-- 1273 (Siddharth, 17 Dec): RKS tax invoice numbers.
--   His words: "tax invoices will be numbered starting from RKS2627056".
--   1. A new counter rks_inv for RKS, FY 2627, set at 55, so the next RKS tax invoice is RKS2627056, then RKS2627057 and on.
--      Format: RKS + FY code (2627) + the number with at least 3 digits (056; 1000 and up print in full). Next FY the counter
--      starts again at 1 (RKS2728001) unless a row for that year is set first.
--   2. create_tax_invoice: when an RKS proforma becomes a Tax Invoice it takes the next rks_inv number as invoice_no and erp_ref
--      (the proforma number is kept in proforma_no), the same way Kinetic already renumbers with KLINV. Credit and debit notes
--      are not renumbered. Existing invoices keep their numbers (RKS has 5 draft proformas and no tax invoice yet).
--   3. The ERP PDF prints this number and the Zoho push sends it as the Zoho invoice number (app code, same push).
-- No begin/commit inside, so the rolled-back proof can wrap it. Undo: 1273_undo.sql.

do $$
declare v_rks uuid; v_last int;
begin
  select id into v_rks from public.tenants where id::text like '1aca8f16%' limit 1;
  if v_rks is null then raise exception '1273: RKS company not found'; end if;
  insert into public.document_sequences (tenant_id, series, fy_code, last_value) values (v_rks, 'rks_inv', '2627', 55)
  on conflict (tenant_id, series, fy_code) do nothing;
  select last_value into v_last from public.document_sequences where tenant_id = v_rks and series = 'rks_inv' and fy_code = '2627';
  if v_last <> 55 then raise exception '1273: the rks_inv counter already stands at %, not changed', v_last; end if;
end $$;

create or replace function public._1273_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception '1273 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

select public._1273_patch('public.create_tax_invoice(uuid)'::regprocedure,
  $p$update public.invoices set proforma_no = inv.invoice_no, invoice_no = v_ino, erp_ref = v_ino, series = upper(v_isr), seq = v_isq, fy_code = public.fy_code()
     where id = inv.id;
  end if;$p$,
  $p$update public.invoices set proforma_no = inv.invoice_no, invoice_no = v_ino, erp_ref = v_ino, series = upper(v_isr), seq = v_isq, fy_code = public.fy_code()
     where id = inv.id;
  elsif inv.doc_kind = 'Proforma' and exists (select 1 from public.tenants t where t.id = inv.tenant_id and t.name ilike 'rks%') then
    -- 1273: RKS tax invoice numbers RKS2627056, RKS2627057 ... (counter rks_inv per FY)
    v_isq := public.next_document_number('rks_inv', public.fy_code());
    v_ino := 'RKS' || public.fy_code() || lpad(v_isq::text, 3, '0');
    update public.invoices set proforma_no = inv.invoice_no, invoice_no = v_ino, erp_ref = v_ino, series = 'RKS', seq = v_isq, fy_code = public.fy_code()
     where id = inv.id;
  end if;$p$);
drop function public._1273_patch(regprocedure, text, text);
