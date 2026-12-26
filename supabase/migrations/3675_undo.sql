-- Undo 3675. A file that was taken off stays in its row with its reason (the columns stay); it is shown again, as before this change.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3675 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3675;
drop trigger if exists a_booking_document_kept on public.booking_documents;
drop policy if exists "removed files are out of the lists" on public.booking_documents;
drop policy if exists "nvocc papers are kept" on storage.objects;
drop policy if exists "nvocc papers are not replaced" on storage.objects;
drop function if exists public._nv_file_kept(text, timestamptz), public.nv_doc_remove(uuid, text), public.nv_doc_restore(uuid), public.nv_docs_removed(uuid), public.nv_doc_makers(uuid), public.nv_doc_move(uuid, text, text), public._nv_doc_mine(uuid, boolean), public._nv_doc_places(), public._nv_doc_never(text, text), public.tg_booking_document_kept();
notify pgrst, 'reload schema';
