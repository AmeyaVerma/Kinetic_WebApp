-- Undo of 4067. The uploaded bonds stay in the customers' profiles as ordinary papers.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4067) then raise exception '4067 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4067 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger a_factory_bond on public.party_documents;
drop function public.guard_factory_bond(), public.factory_bond_add(uuid, int, text, jsonb, text), public.kl_bond_state(uuid), public._kl_bond(uuid), public._bond_years(date);
drop index public.party_documents_bond, public.parties_name_key;
delete from public._functions_before where migration = 4067;
notify pgrst, 'reload schema';
