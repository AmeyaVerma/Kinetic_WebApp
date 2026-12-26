-- Undo 3741. The SI files stay with the booking's documents. What was read and marked is kept in its three tables, which no session can read.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.kl_si_mark(uuid, text, text, text, text), public.kl_si_read_save(uuid, int, jsonb, text), public.kl_si_belongs(uuid, uuid), public.kl_si_list(uuid), public._kl_si_mine(uuid), public._kl_si_files(uuid);
delete from public._functions_before where migration = 3741;
notify pgrst, 'reload schema';
