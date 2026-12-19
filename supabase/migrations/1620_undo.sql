-- Undo 1620: drops the automatic-run lease and the tries list. No booking, BL read or fill is touched.
begin;
drop function if exists public.bl_auto_recent_tries(integer, integer);
drop function if exists public.bl_auto_tried(uuid, text, integer, text, text);
drop function if exists public.bl_auto_release();
drop function if exists public.bl_auto_claim(integer);
drop function if exists public._bl_auto_ok();
drop table if exists public.bl_auto_tries;
drop table if exists public.bl_auto_lease;
commit;
