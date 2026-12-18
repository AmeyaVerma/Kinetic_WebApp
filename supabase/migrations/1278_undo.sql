-- Undo 1278: back to Admin or the "print identity" tick only.
create or replace function public.print_identity()
returns table (invoice_address text, lut_number text, invoice_terms text[], bank_name text, bank_account text, bank_ifsc text)
language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if not public.acc_gate('rb.documents.print_identity.use', (public.auth_role() = 'admin')) then
    return query select null::text, null::text, null::text[], null::text, null::text, null::text;
    return;
  end if;
  return query select c.invoice_address, c.lut_number, c.invoice_terms, c.bank_name, c.bank_account, c.bank_ifsc
    from public.company_settings c where c.tenant_id = public.auth_tenant_id() limit 1;
end $function$;
