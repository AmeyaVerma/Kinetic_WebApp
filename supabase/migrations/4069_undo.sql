-- Undo of 4069. Certificates already made stay. Who had the right goes to _data_before_4069.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4069) then raise exception '4069 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4069 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop policy "certificate drafts read" on public.ff_doc_drafts;
drop policy "certificate files insert" on storage.objects;
drop policy "certificate files insert nvocc" on storage.objects;
drop function public._may_cert();
drop table if exists public._data_before_4069;
create table public._data_before_4069 as select * from public.access_grants where key = 'rb.documents.freight_cert.use';
alter table public._data_before_4069 enable row level security;
revoke all on public._data_before_4069 from public, anon, authenticated;
delete from public.access_grants where key = 'rb.documents.freight_cert.use';
delete from public.access_items where key = 'rb.documents.freight_cert.use';
delete from public.access_catalogue where key = 'rb.documents.freight_cert.use';
delete from public._functions_before where migration = 4069;
notify pgrst, 'reload schema';
