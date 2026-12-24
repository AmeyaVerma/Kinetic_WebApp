-- Undo 3309: the records as they stood before. The bank matches go back only while the old line row still exists (it does; removed lines are kept).
do $x$ begin
  update public.bank_txn_links set txn_id = moved_from, moved_from = null where moved_from is not null and removed_at is null
     and id in ('305c696a-2dfd-4674-8fb1-f9b1e0341408', 'aeffb9a5-17d3-47f5-a50d-2a3dd02b04a2', 'cfbd5355-8f39-4966-a87b-f900077144f2', 'cd099957-c168-4c3b-beab-1e5750aa2e8a');
  update public.invoices set status = 'Zoho synced' where id = 'fc21e874-96c9-4a1e-9486-119c459f9258' and status = 'Paid';
  -- guard_erp_invoice keeps a Zoho link once it is set, on purpose. To undo the four links an admin must decide; only the status of RKS2627056 is put back here.
  update public.invoices set status = 'Approved' where id = '723a6655-c7a3-4dd6-ae3d-18cc68b6096c' and status = 'Zoho synced' and paid_at is null;
end $x$;
