-- Undo 3830: the customer portal rules stop at Kinetic, and portal_money_roles is what it was before 3830. Run it before every other undo of this set. What customers sent or answered stays.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3830 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
select public._portal_put_back_old(3830); -- the old HBL and DO files that 3830 took back show again; nobody is told
delete from public._functions_before where migration = 3830;
notify pgrst, 'reload schema';
