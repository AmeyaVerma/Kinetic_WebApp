-- 0545 (RKS 10 Dec spec, A27): Customer PO on the invoice (not on the booking). Two new invoice columns hold the PO number and the PO document's file;
-- rks_set_invoice_po saves them for anyone with the new tick acc.invoice.po.use (Admin passes once the key exists). The PO number prints on OUR invoice PDF footer;
-- it is not part of what is sent to Zoho (Siddharth, 11 Dec). Nothing on the booking changes.
alter table public.invoices add column if not exists customer_po_number text, add column if not exists customer_po_path text, add column if not exists customer_po_name text;
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('acc.invoice.po.use', 'rks', 'Accounts / Invoicing', 'Customer PO number and document on an invoice: do', 'use', 'acc.invoices.view', 2090)
on conflict (key) do nothing;
create or replace function public.rks_set_invoice_po(p_invoice uuid, p_po_number text, p_path text default null, p_name text default null, p_clear_doc boolean default false) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not (public.is_admin() or public.can('acc.invoice.po.use')) then raise exception 'You do not have the tick for Customer PO on invoices.' using errcode = 'insufficient_privilege'; end if;
  if p_path is not null and split_part(p_path, '/', 1) <> v_t::text then raise exception 'Bad file path'; end if;
  update public.invoices set customer_po_number = nullif(trim(coalesce(p_po_number, '')), ''),
         customer_po_path = case when p_clear_doc then null else coalesce(p_path, customer_po_path) end,
         customer_po_name = case when p_clear_doc then null else coalesce(p_name, customer_po_name) end
   where id = p_invoice and tenant_id = v_t and deleted_at is null;
  if not found then raise exception 'Invoice not found'; end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, new_data, actor_id)
  select v_t, 'invoices', p_invoice, 'UPDATE', jsonb_build_object('event', 'Customer PO set', 'po', nullif(trim(coalesce(p_po_number, '')), '')), auth.uid();
end $$;
revoke all on function public.rks_set_invoice_po(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.rks_set_invoice_po(uuid, text, text, text, boolean) to authenticated;
drop policy if exists "ff-doc-files po insert" on storage.objects;
create policy "ff-doc-files po insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = public.auth_tenant_id()::text and (storage.foldername(name))[2] = 'po' and (public.is_admin() or public.can('acc.invoice.po.use')));
