-- 0896  Siddharth #172: at RKS, Local / Overseas is set from the country and the GSTIN, never picked by hand.
--   A party with a GSTIN is Local. Otherwise a country other than India makes it Overseas; India or a blank country makes it Local.
--   A Control account is left alone. Kinetic and Fedrex parties are untouched (is_rks_tenant).
--   The same rule is in src/lib/partyType.ts, so the screen shows what the database will save.
--   Existing rows are NOT changed here; 0896_proof.sql lists the RKS parties whose saved type disagrees (a dry run).
--   Rollback: drop trigger ac_party_type_from_country_gstin on public.parties; drop function public.party_type_auto(text, text, text);

create or replace function public.party_type_auto(p_current text, p_country text, p_gstin text) returns text
language sql immutable set search_path to 'public' as $$
  select case
    when p_current = 'Control' then 'Control'
    when nullif(trim(coalesce(p_gstin, '')), '') is not null then 'Local'
    when nullif(trim(coalesce(p_country, '')), '') is null then 'Local'
    when trim(p_country) ~* '^(india|bharat|in|ind)$' then 'Local'
    else 'Overseas'
  end
$$;
revoke all on function public.party_type_auto(text, text, text) from public, anon;
grant execute on function public.party_type_auto(text, text, text) to authenticated;

create or replace function public.party_type_from_country_gstin() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  new.party_type := public.party_type_auto(new.party_type, new.country, new.gstin);
  return new;
end $$;

drop trigger if exists ac_party_type_from_country_gstin on public.parties;
create trigger ac_party_type_from_country_gstin
  before insert or update of country, gstin, party_type on public.parties
  for each row execute function public.party_type_from_country_gstin();
