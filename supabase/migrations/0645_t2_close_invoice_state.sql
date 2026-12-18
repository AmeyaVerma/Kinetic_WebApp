-- T2 W2 (34 Close): the Close checklist needs to know whether a booking's tax invoices are all raised, without reading the invoices table for staff.
-- This answers two counts only (tax invoices that are not cancelled, and how many of them are still drafts). No amount, no customer, no number.
-- Anyone who can read the booking may ask. Safe to run twice.
create or replace function public.t2_close_invoice_state(p_ff uuid)
returns table (tax_n integer, draft_n integer)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.can_read_ff() then return; end if;
  if not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null) then return; end if;
  return query
    select count(*)::int, count(*) filter (where coalesce(i.status, '') = 'Draft')::int
      from public.invoices i
     where i.ff_shipment_id = p_ff and i.tenant_id = public.auth_tenant_id() and i.doc_kind = 'Tax Invoice'
       and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void');
end $$;
revoke all on function public.t2_close_invoice_state(uuid) from public, anon;
grant execute on function public.t2_close_invoice_state(uuid) to authenticated;
