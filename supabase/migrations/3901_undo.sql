-- Undo 3901: payments, bills and bank as before. Columns and the papers table go only while nothing is in them, so no payment proof is ever lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists cfs_receipt_before on public.cfs_receipts;
drop trigger if exists cfs_receipts_bank on public.cfs_receipts;
drop trigger if exists cfs_bill_payments_bank on public.cfs_bill_payments;
drop function if exists public.cfs_receipt_before();
drop function if exists public.cfs_bank_link();
drop function if exists public.cfs_bank_free(text);
drop function if exists public.cfs_bank_import(jsonb);
do $c$ begin
  if not exists (select 1 from public.cfs_receipts where bank_txn_id is not null or paid_how is not null or tds_letter_path is not null) then alter table public.cfs_receipts drop column if exists tds_letter_path, drop column if exists tds_letter_at, drop column if exists paid_how, drop column if exists bank_txn_id; end if;
  if not exists (select 1 from public.cfs_bill_payments where bank_txn_id is not null or advice_path is not null) then alter table public.cfs_bill_payments drop column if exists advice_path, drop column if exists bank_txn_id; end if;
  if not exists (select 1 from public.cfs_bank_txns where import_key is not null) then drop index if exists public.cfs_bank_import_key; alter table public.cfs_bank_txns drop column if exists import_key, drop column if exists source; end if;
  if to_regclass('public.cfs_bill_files') is not null then if not exists (select 1 from public.cfs_bill_files) then drop table public.cfs_bill_files; end if; end if;
end $c$;
-- the folder rule stays narrow for papers with money on them while the papers table is still there
do $p$ begin
  if to_regclass('public.cfs_bill_files') is null then
    drop policy if exists "cfs files read" on storage.objects;
    create policy "cfs files read" on storage.objects for select to authenticated using (bucket_id = 'cfs-files' and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then public.cfs_ok((storage.foldername(name))[1]::uuid, 'cfs.jo.view') else false end);
    drop policy if exists "cfs files write" on storage.objects;
    create policy "cfs files write" on storage.objects for insert to authenticated with check ((bucket_id = 'cfs-files') and
      case when ((storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
        then (public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.jo.use') or public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.noc.use') or public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.invoices.use'))
        else false end);
  end if;
end $p$;
delete from public.cfs_config where key ~ '^(inv|pi|noc)_pattern_(mswc|drt)$';
delete from public._functions_before where migration = 3901;
notify pgrst, 'reload schema';
