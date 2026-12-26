-- Undo 3402.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3402 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3402;
drop trigger if exists zz_bl_file_moved on public.ff_doc_files;
drop function if exists public.tg_bl_file_moved();
drop trigger if exists zz_bl_check_confirmed on public.bl_checks;
drop function if exists public.tg_bl_check_confirmed();
drop function if exists public._bl_bell_refresh(uuid, uuid);
drop function if exists public._bl_bell(uuid, uuid, text);
drop function if exists public._bl_bell_text(uuid);
drop function if exists public._bl_bell_for(uuid, uuid);
drop table if exists public.bl_notice_people;
