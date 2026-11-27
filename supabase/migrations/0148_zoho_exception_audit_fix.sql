-- Fix to 0147: audit_log only accepts INSERT/UPDATE/DELETE and the named signing actions, so the explicit
-- 'ZOHO_EXCEPTION' audit row was refused. The exception is already logged: the UPDATE of the invoice row is
-- audited by invoices_audit with the old and new values (reason, who, when), so the extra insert is dropped.
create or replace function public.allow_zoho_before_tax(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text; n integer;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can allow a Zoho draft before the Tax Invoice.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.zoho_fn', '1', true);
  update public.invoices set zoho_exception_reason = trim(p_reason), zoho_exception_by = coalesce(v_me, 'Admin'), zoho_exception_at = now()
   where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and zoho_invoice_id is null;
  get diagnostics n = row_count;
  perform set_config('app.zoho_fn', '', true);
  if n = 0 then raise exception 'That invoice is not waiting for Zoho.' using errcode = 'no_data_found'; end if;
end $fn$;
