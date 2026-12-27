-- Undo 4003: the search answers as before (rks_smart_search was not touched). Nothing was saved, so nothing is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.search_bookings(text, text[], int); drop function if exists public._find_bookings(uuid, text, text[], int);
drop function if exists public._field_has(text, boolean, text); drop function if exists public._booking_fields(uuid); drop function if exists public._slip(text, text);
delete from public._functions_before where migration = 4003;
notify pgrst, 'reload schema';
