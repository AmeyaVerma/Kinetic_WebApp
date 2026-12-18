-- 0734 (12 Dec, Siddharth 26): Parties = Customers on RKS.
-- 1. Fix the party with no role: an RKS party (not merged, not a Control row) with no role tag becomes a Customer. Dry run on 12 Dec: 1 row,
--    PTY-00258 Foremost Marbles (Local, no bookings, added 10 Dec).
-- 2. From now on an RKS party saved with no role is tagged Customer, so the one list never has a party with no role. Kinetic and Fedrex unchanged.
-- 3. Old names kept as aliases after a merge are searchable: aliases_text holds them as one line (kept in step by a trigger), so the search box and
--    pickers can match it like a name. merge_parties already writes the dropped party's name into the kept party's aliases.

-- 1
update public.parties p
   set roles = array['Customer']
 where public.is_rks_tenant(p.tenant_id)
   and coalesce(cardinality(p.roles), 0) = 0
   and p.merged_into is null
   and p.party_type <> 'Control';

-- 2 + 3
alter table public.parties add column if not exists aliases_text text;

create or replace function public.parties_roles_aliases_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' and coalesce(cardinality(new.roles), 0) = 0 and new.party_type is distinct from 'Control' and public.is_rks_tenant(new.tenant_id) then
    new.roles := array['Customer'];
  end if;
  new.aliases_text := nullif(array_to_string(coalesce(new.aliases, '{}'::text[]), ' | '), '');
  return new;
end $$;

drop trigger if exists parties_roles_aliases on public.parties;
create trigger parties_roles_aliases before insert or update of aliases, roles on public.parties
  for each row execute function public.parties_roles_aliases_trg();
revoke all on function public.parties_roles_aliases_trg() from public, anon, authenticated;

update public.parties
   set aliases_text = nullif(array_to_string(aliases, ' | '), '')
 where coalesce(cardinality(aliases), 0) > 0
   and aliases_text is distinct from nullif(array_to_string(aliases, ' | '), '');
