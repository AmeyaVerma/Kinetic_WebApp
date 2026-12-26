-- Undo 3830: the customer portal rules stop at Kinetic, and portal_money_roles is what it was before 3830. Run it before every other undo of this set. What customers sent or answered stays.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3830 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3830;
notify pgrst, 'reload schema';
