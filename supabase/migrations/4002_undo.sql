-- Undo 4002: the reefer sheet goes from the screens. Its rates and the changes per booking are kept as lc_sheets_kept_4002 and lc_sheet_bookings_kept_4002.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.lc_sheet_booking_save(text, uuid, uuid, jsonb, int); drop function if exists public.lc_sheet_save(text, jsonb, jsonb, int); drop function if exists public.lc_sheet_get(text, uuid, uuid);
drop function if exists public._lc_sheet_right(text); drop function if exists public._lc_sheet_line(jsonb, boolean);
do $k$ declare t text; begin
  foreach t in array array['lc_sheets', 'lc_sheet_bookings'] loop
    if to_regclass('public.' || t || '_kept_4002') is null then execute format('create table public.%I as table public.%I', t || '_kept_4002', t); else execute format('insert into public.%I select * from public.%I', t || '_kept_4002', t); end if;
    execute format('alter table public.%I enable row level security', t || '_kept_4002'); execute format('revoke all on public.%I from public, anon, authenticated', t || '_kept_4002'); execute format('drop table public.%I', t);
  end loop;
end $k$;
delete from public._functions_before where migration = 4002;
notify pgrst, 'reload schema';
