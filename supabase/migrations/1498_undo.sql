-- undo 1498
drop function if exists public.bl_layout_hint_remove(uuid);
drop function if exists public.bl_layout_hint_used(uuid[]);
drop function if exists public.bl_layout_hint_save(text, text, text, text, int, jsonb, text, uuid, uuid);
drop table if exists public.bl_layout_hints;
