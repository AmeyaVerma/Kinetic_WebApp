-- Undo 3636: another file can be chosen again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3636 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3636;
drop trigger if exists kl_one_backside on public.company_settings; drop trigger if exists kl_one_backside on public.document_versions; drop function if exists public.tg_kl_one_backside();
notify pgrst, 'reload schema';
