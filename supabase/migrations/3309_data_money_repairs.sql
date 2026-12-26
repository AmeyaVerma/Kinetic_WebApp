-- 3309 DATA (F2, F7, F58). Exact records, RKS only (tenant 1aca8f16-a17c-4a99-96a9-a67302d0a430). Run after 3301 and 3303. Each step checks the record still
-- stands as written here and stops the whole file if it does not; a record already corrected is left alone.
--
-- F2, the four matches lost on 24 Dec. bank_txn_links.txn_id, old -> new (same account, date, amount and bank reference):
--   305c696a-2dfd-4674-8fb1-f9b1e0341408  PF2627-0013 413340.45   4363049000000252025 -> 4363049000000253312
--   aeffb9a5-17d3-47f5-a50d-2a3dd02b04a2  PF2627-0016 240976.23   4363049000000252025 -> 4363049000000253312
--   cfbd5355-8f39-4966-a87b-f900077144f2  PF2627-0015 365112.96   4363049000000252025 -> 4363049000000253312
--   cd099957-c168-4c3b-beab-1e5750aa2e8a  PF2627-0010 462927.00   4363049000000214121 -> 4363049000000253578
-- F7, RKS2627064 (fc21e874-96c9-4a1e-9486-119c459f9258): status 'Zoho synced' -> 'Paid'. Settled: 240976.23 received + 4154.77 TDS = 245131.00. paid_at stays 2026-12-24 08:28:52 UTC.
-- F58, linked to the invoice Zoho already holds with the same number, customer and total (zoho_invoice_id, zoho_invoice_number, zoho_status were all null):
--   RKS2627056 723a6655-c7a3-4dd6-ae3d-18cc68b6096c -> 4363049000000185819  341476  Overdue; status 'Approved' -> 'Zoho synced', as every linked unpaid invoice
--   RKS2627057 82fc77a9-bac6-4086-9872-e3f985baa126 -> 4363049000000185881   94235  Paid
--   RKS2627058 ce7af3bc-3a91-4ab8-ba0e-18542a1dde0c -> 4363049000000223096    2360  Paid
--   RKS2627059 034f6045-2513-4f6c-9f7f-6a79c48c1e8a -> 4363049000000223120   10915  Paid

do $x$
declare c constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; e text[]; i public.invoices%rowtype; d public.zoho_books_docs; n int;
begin
  perform public._bank_links_follow(c);
  select count(*) into n from public.bank_txn_links k where k.tenant_id = c and (k.removed_at is not null
     or (k.txn_id = '4363049000000253312' and k.id in ('305c696a-2dfd-4674-8fb1-f9b1e0341408', 'aeffb9a5-17d3-47f5-a50d-2a3dd02b04a2', 'cfbd5355-8f39-4966-a87b-f900077144f2'))
     or (k.txn_id = '4363049000000253578' and k.id = 'cd099957-c168-4c3b-beab-1e5750aa2e8a'))
     and k.id in ('305c696a-2dfd-4674-8fb1-f9b1e0341408', 'aeffb9a5-17d3-47f5-a50d-2a3dd02b04a2', 'cfbd5355-8f39-4966-a87b-f900077144f2', 'cd099957-c168-4c3b-beab-1e5750aa2e8a');
  if n <> 4 then raise exception '3309: % of the 4 bank matches are where they should be', n; end if;

  update public.invoices set status = 'Paid' where id = 'fc21e874-96c9-4a1e-9486-119c459f9258' and status = 'Zoho synced' and paid_at is not null and public._invoice_balance(id) <= 0.005;
  if not exists (select 1 from public.invoices where id = 'fc21e874-96c9-4a1e-9486-119c459f9258' and (status = 'Paid' or public._invoice_balance(id) > 0.005)) then raise exception '3309: RKS2627064 is not as expected'; end if;

  perform set_config('app.zoho_fn', '1', true);
  foreach e slice 1 in array array[
    array['723a6655-c7a3-4dd6-ae3d-18cc68b6096c', '4363049000000185819', 'RKS2627056'], array['82fc77a9-bac6-4086-9872-e3f985baa126', '4363049000000185881', 'RKS2627057'],
    array['ce7af3bc-3a91-4ab8-ba0e-18542a1dde0c', '4363049000000223096', 'RKS2627058'], array['034f6045-2513-4f6c-9f7f-6a79c48c1e8a', '4363049000000223120', 'RKS2627059']
  ] loop
    select * into i from public.invoices where id = e[1]::uuid and tenant_id = c for update;
    if i.zoho_invoice_id = e[2] then continue; end if; -- linked meanwhile
    select * into d from public.zoho_books_docs where tenant_id = c and kind = 'invoice' and zoho_id = e[2] and removed_at is null and status not in ('void', 'draft');
    if i.id is null or i.zoho_invoice_id is not null or i.deleted_at is not null or i.erp_ref is distinct from e[3] or d.number is distinct from e[3] or d.total is distinct from i.grand_total then raise exception '3309: % is not as expected', e[3]; end if;
    update public.invoices set zoho_invoice_id = d.zoho_id, zoho_invoice_number = d.number, zoho_status = case d.status when 'paid' then 'Paid' when 'overdue' then 'Overdue' else 'Sent' end,
           zoho_pushed_at = now(), zoho_pushed_by = 'Linked to the invoice already in Zoho (3309)', zoho_last_read_at = now(), zoho_synced_at = now(), zoho_last_error = null, zoho_last_error_at = null,
           status = case when status = 'Paid' then 'Paid' else 'Zoho synced' end
     where id = i.id;
  end loop;
  perform set_config('app.zoho_fn', '', true);
end $x$;
