-- Undo 4020: a written reason is needed again before an invoice that differs from the booking goes for approval. Put the website back first: the new page has no box for it.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4020 and signature = '(done)') then raise exception '4020 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4020 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4020;
notify pgrst, 'reload schema';
