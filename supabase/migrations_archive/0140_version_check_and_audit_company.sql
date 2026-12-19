-- Phase 7 leftovers.
--   REQ-033  two people editing one record: bookings, shipments and BLs carry a
--            version that goes up on every update; the booking screen saves only
--            if the version is still the one it opened with.
--   REQ-104  an audit row records which company the person was working in, so a
--            change to a shared master shows whose Admin made or approved it.

alter table public.bookings     add column if not exists version integer not null default 1;
alter table public.ff_shipments add column if not exists version integer not null default 1;
alter table public.bls          add column if not exists version integer not null default 1;

create or replace function public.bump_version() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  new.version := coalesce(old.version, 1) + 1;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['bookings','ff_shipments','bls'] loop
    execute format('drop trigger if exists zz_bump_version on public.%I', t);
    execute format('create trigger zz_bump_version before update on public.%I for each row execute function public.bump_version()', t);
  end loop;
end $$;

alter table public.audit_log add column if not exists actor_tenant_id uuid default public.auth_tenant_id();
