-- Undo 2650: everyone is back on the full screens (the app reads a missing column as off).
alter table public.memberships drop column if exists simple_view;
