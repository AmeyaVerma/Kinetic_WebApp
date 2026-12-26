-- Undo 3704: the column goes; the screens then show the common parts to everyone on the MD view. Run 3705_undo.sql first.
alter table public.memberships drop column if exists md_parts;
delete from public._functions_before where migration = 3704;
notify pgrst, 'reload schema';
