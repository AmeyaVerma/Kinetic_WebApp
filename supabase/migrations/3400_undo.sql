-- Undo 3400. Papers taken off with a reason are put back first, so none is lost with the table.
drop trigger if exists party_document_kept on public.party_documents;
insert into public.party_documents select (jsonb_populate_record(null::public.party_documents, r.was)).* from public.party_documents_removed r
 where exists (select 1 from public.parties p where p.id = r.party_id) on conflict (id) do nothing;
drop policy if exists "papers are never deleted directly" on public.party_documents;
drop policy if exists "party papers are kept" on storage.objects;
drop policy if exists "party papers are not replaced" on storage.objects;
drop function if exists public.remove_party_document(uuid, text);
drop function if exists public.restore_party_document(uuid);
drop function if exists public.removed_party_documents(uuid);
drop function if exists public._party_paper_mine(text);
drop function if exists public.tg_party_document_kept();
drop table if exists public.party_documents_removed;
drop function if exists public.restore_ff_doc_file(uuid);
drop function if exists public.removed_ff_doc_files(uuid);
drop function if exists public.move_ff_doc_file(uuid, text, text);
drop function if exists public._doc_move(uuid, text, text, text);
drop function if exists public.ff_same_file_elsewhere(uuid, text, bigint);
drop function if exists public._doc_base_name(text);
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3400 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3400;
drop function if exists public._doc_take_off_no(uuid);
drop function if exists public._accounts_slot(text);
drop function if exists public._accounts_or_admin();
