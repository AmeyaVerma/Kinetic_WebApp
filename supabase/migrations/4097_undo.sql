-- Takes back 4097: an issued freight certificate can be opened whether or not our sign and stamp are on it, as 4065 left it. No certificate or signature is touched.
set local lock_timeout = '5s';
do $g$ begin
  if not exists (select 1 from public._functions_before where migration = 4097) then raise exception '4097 is not on this database. Nothing was changed.'; end if;
end $g$;
drop trigger ad_cert_portal_signed on public.ff_doc_files;
drop function public.tg_cert_portal_signed();
drop policy "certificate waits for its signature" on storage.objects;
drop function public.cert_locked_list(uuid, uuid);
drop function public.cert_locked(text);
drop index if exists public.ff_doc_files_issued_path;
drop index if exists public.document_versions_cert_path;
delete from public._functions_before where migration = 4097;
notify pgrst, 'reload schema';
