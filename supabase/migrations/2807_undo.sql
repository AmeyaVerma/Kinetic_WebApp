create or replace function public._rks_appr_rules(p_tenant uuid) returns public.rks_invoice_approval_rules
 language sql stable security definer set search_path = public as $$
  select r.* from public.rks_invoice_approval_rules r where r.tenant_id = p_tenant and public.is_rks_tenant(p_tenant)
$$;
delete from public.rks_invoice_approval_rules where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';
