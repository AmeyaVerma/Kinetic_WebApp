-- 1273 undo: RKS tax invoices stop taking RKS numbers (they keep the proforma number again). Invoices already numbered keep their
-- numbers; the rks_inv counter row is left so a later re-run never repeats a number.
create or replace function public._1273_unpatch(p_fn regprocedure, p_old text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  execute regexp_replace(v_def, v_pat, '');
end $$;
select public._1273_unpatch('public.create_tax_invoice(uuid)'::regprocedure,
  $p$elsif inv.doc_kind = 'Proforma' and exists (select 1 from public.tenants t where t.id = inv.tenant_id and t.name ilike 'rks%') then
    -- 1273: RKS tax invoice numbers RKS2627056, RKS2627057 ... (counter rks_inv per FY)
    v_isq := public.next_document_number('rks_inv', public.fy_code());
    v_ino := 'RKS' || public.fy_code() || lpad(v_isq::text, 3, '0');
    update public.invoices set proforma_no = inv.invoice_no, invoice_no = v_ino, erp_ref = v_ino, series = 'RKS', seq = v_isq, fy_code = public.fy_code()
     where id = inv.id;$p$);
drop function public._1273_unpatch(regprocedure, text);
