-- undo of 4081: the papers are needed again before every Tax Invoice. Tax Invoices already made stay.
set local lock_timeout = '5s';
do $g$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4081 and signature = '(done)') then raise exception '4081 is not here. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4081 and signature <> '(done)' loop execute r.body; end loop;
end $g$;
drop function public._kl_tax_docs(uuid, uuid);
drop table public.kl_tax_papers_later;
delete from public._functions_before where migration = 4081;
notify pgrst, 'reload schema';
