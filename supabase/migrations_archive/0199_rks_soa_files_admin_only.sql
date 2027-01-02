-- The SOA files (statement uploads, payment receipts) live in the ff-doc-files bucket under <company>/soa/...
-- The generic "ff-doc-files read/insert" policies let Operations and Documentation staff reach that folder too.
-- A restrictive policy narrows every command on the folder to Admins; the permissive policies cannot widen it.
drop policy if exists "soa files admin only" on storage.objects;
create policy "soa files admin only" on storage.objects as restrictive for all
  using (bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] is distinct from 'soa' or (select public.auth_role()) = 'admin')
  with check (bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] is distinct from 'soa' or (select public.auth_role()) = 'admin');
