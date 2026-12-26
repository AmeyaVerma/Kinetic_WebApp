-- Undo 3641: kl_home_money and md_company_report as they were.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3641 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3641;
notify pgrst, 'reload schema';
