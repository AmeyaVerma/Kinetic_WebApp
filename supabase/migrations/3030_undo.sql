-- Undo 3030: the heading check off (the two BL functions keep calling it and get "no"). rks_alerts gives the same rows and can stay.
create or replace function public._bl_heading(p text) returns boolean language sql immutable set search_path to 'public' as $$ select false $$;
