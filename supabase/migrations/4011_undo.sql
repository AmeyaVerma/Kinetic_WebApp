-- Undo 4011: the rate functions as they were, no rates per agent. Stops when agent rates were saved, so that none is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; f text; begin
  if not exists (select 1 from public._functions_before where migration = 4011 and signature = '(done)') then raise exception '4011 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.lc_rates where agent_id is not null) then raise exception 'Agents have local charges saved. Nothing was changed.'; end if;
  drop function public._lc_resolve(uuid, uuid, uuid, text, uuid, date, uuid), public._lc_stamp(uuid, uuid, text, uuid, uuid), public.lc_sheet(uuid, text, date, uuid, uuid), public.lc_history(uuid, text, uuid, uuid), public.lc_agent(uuid), public._lc_agent(uuid, uuid, uuid);
  for r in select body from public._functions_before where migration = 4011 and signature <> '(done)' loop execute r.body; end loop;
  foreach f in array array['_lc_resolve(uuid,uuid,uuid,text,uuid,date)', '_lc_stamp(uuid,uuid,text,uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; execute 'grant execute on function public.' || f || ' to service_role'; end loop;
  foreach f in array array['lc_sheet(uuid,text,date,uuid)', 'lc_history(uuid,text,uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated, service_role'; end loop;
end $u$;
drop index public.lc_rates_one_a_day;
create unique index lc_rates_one_a_day on public.lc_rates (tenant_id, port_id, direction, coalesce(party_id, '00000000-0000-0000-0000-000000000000'::uuid), charge_id, valid_from) where replaced_at is null;
alter table public.lc_rates drop column agent_id;
delete from public._functions_before where migration = 4011;
notify pgrst, 'reload schema';
