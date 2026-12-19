-- 1620 RKS BL checker runs on its own every 20 seconds (Ameya, 19 Dec 2026: "it should always run automatically in 20 seconds").
-- The BL reader runs in a browser (pdf.js and OCR), so the automatic run is done by the browser of whoever is signed in to RKS with
-- "Check BL" (rb.documents.check_bl.use), not only an Admin: 20 seconds after RKS opens and again every 20 seconds after that.
--   1. bl_auto_lease: one row per company. Only the browser that holds the lease reads, so two people with RKS open never read the
--      same BLs twice. bl_auto_claim takes it (or keeps it) for a minute; bl_auto_release lets it go when the run ends.
--   2. bl_auto_tries: a booking whose BLs could not be read or filled is noted with its files and the reader version, so the next
--      runs skip it for 6 hours instead of reading it again every 20 seconds. A new upload or a new reader version clears the skip.
-- Both tables are read and written only through these functions (RLS on, no policies). RKS only: for Kinetic and Fedrex every function
-- answers false or nothing.

create table if not exists public.bl_auto_lease (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  holder uuid,
  holder_name text,
  until timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.bl_auto_lease enable row level security;

create table if not exists public.bl_auto_tries (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  files_key text not null,
  reader_version integer not null,
  outcome text,
  detail text,
  tried_by uuid,
  tried_at timestamptz not null default now(),
  primary key (ff_shipment_id, files_key, reader_version)
);
alter table public.bl_auto_tries enable row level security;
create index if not exists bl_auto_tries_tenant_at on public.bl_auto_tries (tenant_id, tried_at desc);

create or replace function public._bl_auto_ok() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public.is_rks_tenant(v_t) or not public.can('rb.documents.check_bl.use') then return null; end if;
  return v_t;
end $$;
revoke all on function public._bl_auto_ok() from public, anon;

create or replace function public.bl_auto_claim(p_secs integer default 60) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_t uuid := public._bl_auto_ok(); v_me text; v_got uuid;
begin
  if v_t is null or auth.uid() is null then return false; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.bl_auto_lease as l (tenant_id, holder, holder_name, until, updated_at)
  values (v_t, auth.uid(), v_me, now() + make_interval(secs => greatest(20, least(coalesce(p_secs, 60), 300))), now())
  on conflict (tenant_id) do update set holder = excluded.holder, holder_name = excluded.holder_name, until = excluded.until, updated_at = now()
    where l.until < now() or l.holder = auth.uid()
  returning tenant_id into v_got;
  return v_got is not null;
end $$;

create or replace function public.bl_auto_release() returns void
language plpgsql security definer set search_path = public as $$
declare v_t uuid := public._bl_auto_ok();
begin
  if v_t is null then return; end if;
  update public.bl_auto_lease set until = now(), updated_at = now() where tenant_id = v_t and holder = auth.uid();
end $$;

create or replace function public.bl_auto_tried(p_ff uuid, p_files_key text, p_version integer, p_outcome text, p_detail text) returns void
language plpgsql security definer set search_path = public as $$
declare v_t uuid := public._bl_auto_ok();
begin
  if v_t is null or p_ff is null or coalesce(p_files_key, '') = '' then return; end if;
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = v_t) then return; end if;
  insert into public.bl_auto_tries (tenant_id, ff_shipment_id, files_key, reader_version, outcome, detail, tried_by, tried_at)
  values (v_t, p_ff, p_files_key, p_version, left(p_outcome, 40), left(p_detail, 1000), auth.uid(), now())
  on conflict (ff_shipment_id, files_key, reader_version) do update set outcome = excluded.outcome, detail = excluded.detail, tried_by = excluded.tried_by, tried_at = now();
  -- keep the table small: tries older than a week go
  delete from public.bl_auto_tries where tenant_id = v_t and tried_at < now() - interval '7 days';
end $$;

create or replace function public.bl_auto_recent_tries(p_version integer, p_hours integer default 6)
returns table(ff_shipment_id uuid, files_key text)
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public._bl_auto_ok();
begin
  if v_t is null then return; end if;
  return query select t.ff_shipment_id, t.files_key from public.bl_auto_tries t
   where t.tenant_id = v_t and t.reader_version = p_version and t.tried_at > now() - make_interval(hours => greatest(1, coalesce(p_hours, 6)));
end $$;

revoke all on function public.bl_auto_claim(integer) from public, anon;
revoke all on function public.bl_auto_release() from public, anon;
revoke all on function public.bl_auto_tried(uuid, text, integer, text, text) from public, anon;
revoke all on function public.bl_auto_recent_tries(integer, integer) from public, anon;
grant execute on function public.bl_auto_claim(integer) to authenticated;
grant execute on function public.bl_auto_release() to authenticated;
grant execute on function public.bl_auto_tried(uuid, text, integer, text, text) to authenticated;
grant execute on function public.bl_auto_recent_tries(integer, integer) to authenticated;
revoke all on table public.bl_auto_lease from anon, authenticated;
revoke all on table public.bl_auto_tries from anon, authenticated;
