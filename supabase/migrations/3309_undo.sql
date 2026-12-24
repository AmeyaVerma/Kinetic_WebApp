-- Undo 3309: the records as they stood before. The bank matches go back only while the old line row still exists (it does; removed lines are kept).
do $x$ begin
  update public.bank_txn_links set txn_id = moved_from, moved_from = null where moved_from is not null and removed_at is null
     and id in ('305c696a-2dfd-4674-8fb1-f9b1e0341408', 'aeffb9a5-17d3-47f5-a50d-2a3dd02b04a2', 'cfbd5355-8f39-4966-a87b-f900077144f2', 'cd099957-c168-4c3b-beab-1e5750aa2e8a');
  update public.invoices set status = 'Zoho synced' where id = 'fc21e874-96c9-4a1e-9486-119c459f9258' and status = 'Paid';
  -- guard_erp_invoice keeps a Zoho link once it is set, so it is set aside for these four rows only, and only while the link is still the one 3309 made
  alter table public.invoices disable trigger zz_guard_erp_invoice;
  update public.invoices set zoho_invoice_id = null, zoho_invoice_number = null, zoho_status = null, zoho_pushed_at = null, zoho_pushed_by = null, zoho_last_read_at = null, zoho_synced_at = null,
         status = case when id = '723a6655-c7a3-4dd6-ae3d-18cc68b6096c' and status = 'Zoho synced' and paid_at is null then 'Approved' else status end
   where zoho_pushed_by = 'Linked to the invoice already in Zoho (3309)'
     and id in ('723a6655-c7a3-4dd6-ae3d-18cc68b6096c', '82fc77a9-bac6-4086-9872-e3f985baa126', 'ce7af3bc-3a91-4ab8-ba0e-18542a1dde0c', '034f6045-2513-4f6c-9f7f-6a79c48c1e8a');
  alter table public.invoices enable trigger zz_guard_erp_invoice;
end $x$;
