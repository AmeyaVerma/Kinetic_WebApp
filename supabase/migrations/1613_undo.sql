-- 1613 undo: removes the RKS MNR repairs. Drops rks_mnr_repairs(), set_ff_container_repair() and the table ff_container_repairs,
-- so any repair records typed in since 1613 are removed (their files stay in the container-files bucket). Nothing else is touched.
begin;
drop function if exists public.rks_mnr_repairs(uuid);
drop function if exists public.set_ff_container_repair(uuid, uuid, jsonb);
drop table if exists public.ff_container_repairs;
commit;
