-- 0631_t5_zoho_sync_failure_detail
-- Redesign screen 19 (Zoho sync): each failed push keeps its reason ("GSTIN not found in Zoho contact") so the page can show it.
-- Additive only. The page calls zoho_note_failure after a push is refused; a later successful push clears it.
alter table public.invoices add column if not exists zoho_last_error text;
alter table public.invoices add column if not exists zoho_last_error_at timestamptz;

create or replace function public.zoho_note_failure(p_id uuid, p_error text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can record a Zoho result.' using errcode = 'insufficient_privilege'; end if;
  update public.invoices
     set zoho_last_error = nullif(left(coalesce(p_error, ''), 400), ''),
         zoho_last_error_at = case when nullif(p_error, '') is null then null else now() end
   where id = p_id and tenant_id = public.auth_tenant_id();
end $$;
revoke all on function public.zoho_note_failure(uuid, text) from public;
grant execute on function public.zoho_note_failure(uuid, text) to authenticated;
