-- 0242 (RKS, after TEST of 744d459). NOT APPLIED until Ameya says yes.
-- 1. create_tax_invoice: the LUT refusal names the real document ("before creating the Debit Note"), not always "Tax Invoice".
--    Nothing else in the function changes (copied from live).
-- 2. release_my_invoice_edits(): frees every draft edit claim held by the caller, called on sign-out, so the next person
--    does not wait the 3 minutes.

create or replace function public.create_tax_invoice(p_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare inv public.invoices%rowtype; cs public.company_settings%rowtype; v_me text; v_pct numeric; v_over boolean; v_rks boolean;
begin
  if public.auth_role() not in ('admin', 'finance') then
    raise exception 'Only Finance or an Admin can create a Tax Invoice.' using errcode = 'insufficient_privilege';
  end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null then raise exception 'This invoice is already created.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.invoice_lines where invoice_id = inv.id) then raise exception 'Add at least one item first.' using errcode = 'restrict_violation'; end if;
  select * into cs from public.company_settings where tenant_id = inv.tenant_id;
  if coalesce(trim(cs.gstin), '') = '' then raise exception 'The company GSTIN is missing in Company settings.' using errcode = 'restrict_violation'; end if;
  if inv.tax_treatment = 'ZERO_RATED_LUT' and coalesce(trim(cs.lut_number), '') = '' then
    raise exception 'This is an export. Add the LUT number in Company settings before creating the %.',
      case when coalesce(inv.doc_kind, 'Proforma') = 'Proforma' then 'Tax Invoice' else inv.doc_kind end using errcode = 'restrict_violation';
  end if;
  select exists (select 1 from public.tenants t where t.id = inv.tenant_id and t.name ilike 'rks%') into v_rks;
  if v_rks and inv.doc_kind in ('Credit Note', 'Debit Note') then
    if inv.against_invoice_id is null then raise exception 'Link the original Tax Invoice first.' using errcode = 'restrict_violation'; end if;
    if not exists (select 1 from public.approvals a where a.entity_type = 'invoice_note' and a.entity_id = inv.id::text and a.status = 'Approved') then
      raise exception 'A % needs Admin approval first. Request it with a reason.', inv.doc_kind using errcode = 'restrict_violation';
    end if;
  end if;
  v_pct := coalesce(cs.discount_approval_pct, 5);
  select exists (select 1 from public.invoice_lines l where l.invoice_id = inv.id and l.amount > 0 and l.discount * 100 > l.amount * v_pct) into v_over;
  if v_over and inv.discount_approved_by is null then
    raise exception 'A line discount is above % percent. Ask for approval first (Request discount approval).', v_pct using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set
    doc_kind = case when doc_kind = 'Proforma' then 'Tax Invoice' else doc_kind end,
    status = 'Approved', locked_at = now(), tax_invoice_at = now(), tax_invoice_by = v_me
  where id = inv.id;
  perform set_config('app.erp_invoice_fn', '', true);
end $function$;

create or replace function public.release_my_invoice_edits() returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return; end if;
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set editing_by = null, editing_name = null, editing_at = null where editing_by = auth.uid();
  perform set_config('app.erp_invoice_fn', '', true);
end $$;
revoke all on function public.release_my_invoice_edits() from public, anon;
grant execute on function public.release_my_invoice_edits() to authenticated;
