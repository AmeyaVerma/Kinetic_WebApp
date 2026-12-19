-- Undo 1613: drops the repair functions and the table. Every repair typed in is removed; files already in the container-files bucket stay.
drop function if exists public.delete_ff_container_repair(uuid);
drop function if exists public.save_ff_container_repair(uuid, uuid, uuid, jsonb);
drop function if exists public.rks_container_repairs(uuid);
drop table if exists public.ff_container_repairs;
