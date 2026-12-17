-- 1273 proof. Run as ONE transaction, nothing kept:  begin;  <1273_rks_tax_invoice_numbers.sql>  <this block>  rollback;
-- Checks: the counter stands at 55; an RKS Admin turning a draft proforma (with lines) into a Tax Invoice gets RKS2627056 as
-- invoice_no and erp_ref, the proforma number moves to proforma_no, and the counter moves to 56. Ends in an error on purpose,
-- whose text is the result, so nothing is kept.
do $proof$
declare v_rks uuid; v_admin uuid; v_inv public.invoices%rowtype; v_after public.invoices%rowtype; v_log text := ''; v_last int;
begin
  select id into v_rks from public.tenants where id::text like '1aca8f16%' limit 1;
  select user_id into v_admin from public.memberships where tenant_id = v_rks and role = 'admin' limit 1;
  select last_value into v_last from public.document_sequences where tenant_id = v_rks and series = 'rks_inv' and fy_code = '2627';
  v_log := v_log || format(E'\ncounter before: %s', v_last);
  select i.* into v_inv from public.invoices i where i.tenant_id = v_rks and i.doc_kind = 'Proforma' and i.locked_at is null and i.made_in_erp
    and exists (select 1 from public.invoice_lines l where l.invoice_id = i.id) order by i.created_at desc limit 1;
  if v_inv.id is null then v_log := v_log || E'\nno draft proforma with lines to test on';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.create_tax_invoice(v_inv.id);
    exception when others then v_log := v_log || E'\ncreate_tax_invoice refused: ' || sqlerrm;
    end;
    execute 'reset role';
    select * into v_after from public.invoices where id = v_inv.id;
    select last_value into v_last from public.document_sequences where tenant_id = v_rks and series = 'rks_inv' and fy_code = '2627';
    v_log := v_log || format(E'\n%s %s: was %s, now invoice_no %s erp_ref %s proforma_no %s kind %s; counter %s',
      case when v_after.invoice_no = 'RKS2627056' and v_after.erp_ref = 'RKS2627056' and v_after.proforma_no = v_inv.invoice_no and v_last = 56 then 'ok' else 'FAIL' end,
      'tax invoice', v_inv.invoice_no, v_after.invoice_no, v_after.erp_ref, v_after.proforma_no, v_after.doc_kind, v_last);
  end if;
  raise exception 'PROOF-RESULT:%', v_log;
end $proof$;
