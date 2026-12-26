-- Undo 3674. Certificates already made stay (the wider list of document types stays with them when there are any).
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3674 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3674;
drop function if exists public.kl_cert_freight(uuid);
do $c$ begin if not exists (select 1 from public.document_versions where doc_type = 'freight_cert') then
  alter table public.document_versions drop constraint if exists document_versions_doc_type_check;
  alter table public.document_versions add constraint document_versions_doc_type_check check (doc_type = any (array['bl', 'backside', 'container_sheet', 'cro', 'onboard', 'can', 'do', 'offloading']));
end if; end $c$;
notify pgrst, 'reload schema';
