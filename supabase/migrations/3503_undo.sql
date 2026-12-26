-- Undo 3503. The columns, and the file chosen, stay; nothing is deleted.
alter table public.company_settings drop constraint if exists kl_bl_backside_both;
