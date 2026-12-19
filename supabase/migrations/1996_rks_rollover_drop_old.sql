-- 1996: run only after the app with roll-over at fault (1995) is deployed on the live site. Drops the old 12-argument
-- ff_roll_over, so no roll-over can be saved without who is at fault (agent, line, customer or forwarder). Undo: 1996_undo.sql.
begin;
drop function if exists public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text);
notify pgrst, 'reload schema';
commit;
