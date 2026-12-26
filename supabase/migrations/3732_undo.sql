-- Undo 3732: no list of profits; the column then falls back to a dash. Run before the undo of 3640.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.kl_booking_profits();
delete from public._functions_before where migration = 3732;
notify pgrst, 'reload schema';
