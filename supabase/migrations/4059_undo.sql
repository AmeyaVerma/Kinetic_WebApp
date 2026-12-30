-- Undo of 4059. What was typed for the ODeX sheets is taken out with it, because the old rule has no place for it; everything else stays.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4059) then raise exception '4059 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4059 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public.ff_doc_drafts where slot = 'ODEX_HBL';
alter table public.ff_doc_drafts drop constraint ff_doc_drafts_slot_check;
alter table public.ff_doc_drafts add constraint ff_doc_drafts_slot_check check (slot in ('CAN', 'FREIGHT_CERT', 'DO_REQUEST', 'JOB_ORDER', 'HBL_DRAFT'));
delete from public._functions_before where migration = 4059;
notify pgrst, 'reload schema';
