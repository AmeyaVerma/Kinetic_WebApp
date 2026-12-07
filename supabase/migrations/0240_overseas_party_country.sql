-- 0240 (RKS): the Add Party form's rule, on the server too. An Overseas party needs a country, and it cannot be India:
-- invoicing reads a blank country as India, so a Debit Note or invoice to that party then fails on its tax type.
-- Checked on insert, and on update only when the party type or the country changes, so the 2 RKS Overseas parties that
-- have no country today can still be edited for other fields (they are refused only when someone touches type/country).
create or replace function public.guard_party_country() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_rks_tenant(new.tenant_id) or new.party_type is distinct from 'Overseas' then return new; end if;
  if coalesce(trim(new.country), '') = '' then
    raise exception 'Country is required for an Overseas party (it decides the tax type on invoices).' using errcode = 'check_violation';
  end if;
  if trim(new.country) ~* '^india$' then
    raise exception 'An Overseas party cannot have India as its country. Choose Local, or enter the foreign country.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke all on function public.guard_party_country() from public, anon;

drop trigger if exists guard_party_country on public.parties;
create trigger guard_party_country before insert or update of party_type, country on public.parties
  for each row execute function public.guard_party_country();
