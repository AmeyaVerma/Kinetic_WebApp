-- Undo 1570: drops the roll-over function and the ff_rollovers table. Every roll-over record is lost. The vessels, voyages and ETAs
-- the roll-overs already switched on the bookings stay as they are now (they were ordinary booking edits, also in History).
begin;
drop function if exists public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text);
drop table if exists public.ff_rollovers;
commit;
