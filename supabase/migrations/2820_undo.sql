-- Undo 2820. WARNING: this re-opens audit finding H3 (portal logins can read MBL, shipping line, hold/cancel reasons and internal notes again).
-- The app keeps working either way: it falls back to the direct reads when the portal_my_* functions are missing.
do $do$
declare t text;
begin
  foreach t in array array['bookings', 'bl_state', 'bls', 'invoices', 'invoice_lines', 'booking_containers', 'kl_delivery_orders',
                           'parties', 'booking_documents', 'booking_milestones'] loop
    execute format('drop policy if exists "portal fence: no direct reads" on public.%I', t);
  end loop;
end $do$;

-- Storage policy back to its 0116 form.
drop policy if exists "portal adds customer files" on storage.objects;
create policy "portal adds customer files" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'booking-documents'
    and (storage.foldername(name))[2] = 'customer'
    and public.portal_kind() is not null
    and exists (select 1 from public.bookings b
                 where b.id::text = (storage.foldername(objects.name))[1] and public.portal_can_see_booking(b.id))
  );

drop function if exists public.portal_invoice_file(uuid);
drop function if exists public.portal_booking_document_file(uuid);
drop function if exists public.portal_my_invoices();
drop function if exists public._portal_invoice_ids();
drop function if exists public.portal_my_documents();
drop function if exists public.portal_my_milestones();
drop function if exists public.portal_my_bookings();
drop function if exists public._portal_doc_hidden(text);
drop function if exists public._portal_fenced();
