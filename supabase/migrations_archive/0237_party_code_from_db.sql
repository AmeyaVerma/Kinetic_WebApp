-- 0237 (BUG-1): a new party's PTY-nnnnn code is given by the database, not by the browser.
-- The browser worked out max+1 from the parties it had loaded; a stale or partial list gave a code that already
-- exists (duplicate key parties_tenant_id_code_key). Now any new PTY-style (or empty) code is replaced with the
-- tenant's real max+1, under a per-tenant lock so two people adding at once cannot get the same code.
-- Other codes (imports that keep a legacy code, test rows) are left alone.

create or replace function public.assign_party_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max int;
begin
  if new.code is not null and new.code !~ '^PTY-\d{5}$' then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('parties_code:' || new.tenant_id::text));
  select coalesce(max(substring(code from 5)::int), 0) into v_max
    from public.parties
   where tenant_id = new.tenant_id and code ~ '^PTY-\d{5}$';
  new.code := 'PTY-' || lpad((v_max + 1)::text, 5, '0');
  return new;
end;
$$;

revoke all on function public.assign_party_code() from public, anon;

drop trigger if exists a00_assign_party_code on public.parties;
create trigger a00_assign_party_code
  before insert on public.parties
  for each row execute function public.assign_party_code();
