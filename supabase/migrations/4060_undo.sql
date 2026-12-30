-- Undo of 4060: the card and list go; Fedrex keeps the Zoho numbers typed meanwhile (zoho_ref).
set local lock_timeout = '5s';
drop function if exists public.zoho_mark_entered(text, text, text);
drop function if exists public.zoho_not_closed();
drop function if exists public._zoho_part_right(text, boolean);
drop table if exists public.zoho_entered_marks;
delete from public._functions_before where migration = 4060;
notify pgrst, 'reload schema';
