-- Undo 1997: drops the 13-argument roll-over function and ff_rollovers.at_fault; the 1570 function stays. Who was at fault on each
-- roll-over saved since 1997 is lost; the roll-overs themselves stay. Put the app back to before 1997 first. If 1998 ran, undo it first.
begin;
drop function if exists public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text, text);
alter table public.ff_rollovers drop constraint if exists ff_rollovers_at_fault_check;
alter table public.ff_rollovers drop column if exists at_fault;

notify pgrst, 'reload schema';
commit;
