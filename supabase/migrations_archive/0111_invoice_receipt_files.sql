-- Receipts, and customer downloads of invoice PDFs.
--
-- "Invoices stay viewable. A customer must see an invoice to pay it." and
-- "Statement of account. Paid and unpaid invoices and downloadable receipts."
--
-- The invoice PDF is the Zoho PDF staff attach when they record the invoice
-- (invoices.pdf_path, in the private booking-documents bucket). The receipt is
-- the receipt Zoho produces once the payment is entered there; staff attach it
-- to a PAID invoice here. Neither file is readable from the browser by a
-- customer; both go through the portal-download function, which checks the
-- invoice is published to them (and, for a receipt, paid) before signing a
-- link that lasts about a minute.

alter table public.invoices
  add column if not exists receipt_path text,
  add column if not exists receipt_name text;

create or replace function public.attach_invoice_receipt(p_invoice uuid, p_path text, p_file_name text)
returns void
language plpgsql security definer set search_path to 'public'
as $fn$
declare
  v_inv public.invoices%rowtype;
begin
  if not public.is_staff() then
    raise exception 'Only staff can attach a receipt.' using errcode = 'insufficient_privilege';
  end if;
  select * into v_inv from public.invoices
   where id = p_invoice and tenant_id = public.auth_tenant_id() for update;
  if not found then
    raise exception 'That invoice does not exist.' using errcode = 'no_data_found';
  end if;
  if v_inv.paid_at is null then
    raise exception 'A receipt is attached once the invoice is marked paid.' using errcode = 'restrict_violation';
  end if;
  if (storage.foldername(p_path))[1] is distinct from v_inv.booking_id::text then
    raise exception 'The file must be stored under this invoice''s booking.' using errcode = 'restrict_violation';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'booking-documents' and name = p_path) then
    raise exception 'That file has not been uploaded.' using errcode = 'restrict_violation';
  end if;
  update public.invoices
     set receipt_path = p_path, receipt_name = nullif(trim(p_file_name), '')
   where id = p_invoice;
end
$fn$;
