-- Undo 4027: a closed booking takes no papers from Accounts, RKS takes the same file again, Kinetic Payables shows Zoho bills only. Papers already filed stay.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4027 and signature = '(done)') then raise exception '4027 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4027 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4027;
notify pgrst, 'reload schema';
