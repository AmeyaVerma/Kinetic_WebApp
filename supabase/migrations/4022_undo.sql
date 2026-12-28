-- Undo 4022: an Admin allows a party past the KYC block for 30 days again, with a reason of 10 letters or more at RKS and Kinetic.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4022 and signature = '(done)') then raise exception '4022 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4022 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4022;
drop function if exists public._kyc_allow_days(uuid);
notify pgrst, 'reload schema';
