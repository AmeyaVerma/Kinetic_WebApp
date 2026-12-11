-- 0685 (Wave 3, B8): vessels master dedupe on IMO. Not applied by DEV 25. NOTHING is hard-deleted: a duplicate is marked merged_into the survivor and hidden from the pickers,
-- every reference is repointed, and one audit row per merged vessel keeps what it was (name, IMO, code, legacy id, how many rows moved, who, why).
-- Step 1 (safe, read-only): select * from public.vessels_dedupe_preview();   -- the dry-run list for Ameya: IMO, survivor, duplicate, references each
-- Step 2 (after Ameya's yes): select public.dedupe_vessels_on_imo('Dedupe on IMO, 11 Dec 2026');   -- Admin only; or merge one pair with merge_vessels(survivor, duplicate, reason)

alter table public.vessels add column if not exists merged_into uuid references public.vessels(id);
create index if not exists vessels_imo_idx on public.vessels (tenant_id, (regexp_replace(coalesce(imo_code, ''), '\D', '', 'g')));

create table if not exists public.vessel_merge_audit (
  id bigserial primary key,
  at timestamptz not null default now(),
  by_user uuid default auth.uid(),
  tenant_id uuid not null,
  survivor_id uuid not null,
  merged_id uuid not null,
  merged_name text, merged_imo text, merged_code text, merged_legacy_id text,
  moved jsonb not null default '{}'::jsonb,
  reason text
);
alter table public.vessel_merge_audit enable row level security;
drop policy if exists vma_admin_read on public.vessel_merge_audit;
create policy vma_admin_read on public.vessel_merge_audit for select to authenticated using (public.is_company_admin(tenant_id));

-- merged vessels leave the pickers and lists (the row stays for the audit and for old references that still name it)
drop policy if exists vessels_hide_merged on public.vessels;
create policy vessels_hide_merged on public.vessels as restrictive for select to authenticated using (merged_into is null or public.is_company_admin(tenant_id));

-- how many rows point at a vessel, over every foreign key to vessels(id)
create or replace function public.vessel_ref_count(p_id uuid) returns int
language plpgsql stable security definer set search_path to 'public' as $$
declare r record; n int; total int := 0;
begin
  for r in select c.conrelid::regclass as tbl, a.attname as col from pg_constraint c
             join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
            where c.contype = 'f' and c.confrelid = 'public.vessels'::regclass and c.conrelid <> 'public.vessels'::regclass and c.conrelid <> 'public.vessel_merge_audit'::regclass loop
    execute format('select count(*) from %s where %I = $1', r.tbl, r.col) into n using p_id;
    total := total + n;
  end loop;
  return total;
end $$;
revoke all on function public.vessel_ref_count(uuid) from public, anon, authenticated;

-- dry run: groups of vessels with the same IMO (digits only, 7 long). Survivor = most references, then oldest.
create or replace function public.vessels_dedupe_preview()
returns table (imo text, survivor_id uuid, survivor_name text, duplicate_id uuid, duplicate_name text, survivor_refs int, duplicate_refs int)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.is_company_admin(v_t) then raise exception 'Only an Admin can see this.' using errcode = 'insufficient_privilege'; end if;
  return query
  with v as (
    select x.id, x.name, regexp_replace(coalesce(x.imo_code, ''), '\D', '', 'g') as imo, public.vessel_ref_count(x.id) as refs, x.created_at
      from public.vessels x where x.tenant_id = v_t and x.merged_into is null),
  ranked as (
    select v.*, row_number() over (partition by v.imo order by v.refs desc, v.created_at, v.id) as rn from v where length(v.imo) = 7)
  select s.imo, s.id, s.name, d.id, d.name, s.refs, d.refs from ranked s join ranked d on d.imo = s.imo and s.rn = 1 and d.rn > 1 order by s.imo, d.rn;
end $$;
revoke all on function public.vessels_dedupe_preview() from public, anon;
grant execute on function public.vessels_dedupe_preview() to authenticated;

create or replace function public.merge_vessels(p_survivor uuid, p_duplicate uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare s public.vessels%rowtype; d public.vessels%rowtype; r record; n int; moved jsonb := '{}'::jsonb;
begin
  select * into s from public.vessels where id = p_survivor; select * into d from public.vessels where id = p_duplicate;
  if s.id is null or d.id is null or s.tenant_id <> d.tenant_id then raise exception 'Both vessels must exist in the same company.' using errcode = 'no_data_found'; end if;
  if not public.is_company_admin(s.tenant_id) then raise exception 'Only an Admin can merge vessels.' using errcode = 'insufficient_privilege'; end if;
  if p_survivor = p_duplicate or s.merged_into is not null or d.merged_into is not null then raise exception 'Choose two different vessels that are not already merged.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.master_change_apply', '1', true);
  for r in select c.conrelid::regclass as tbl, a.attname as col from pg_constraint c
             join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
            where c.contype = 'f' and c.confrelid = 'public.vessels'::regclass and c.conrelid <> 'public.vessels'::regclass and c.conrelid <> 'public.vessel_merge_audit'::regclass loop
    execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using p_survivor, p_duplicate;
    get diagnostics n = row_count;
    if n > 0 then moved := moved || jsonb_build_object(r.tbl::text || '.' || r.col, n); end if;
  end loop;
  -- the survivor takes any detail it lacks from the duplicate
  update public.vessels set code = coalesce(code, d.code), vessel_type = coalesce(vessel_type, d.vessel_type), nationality = coalesce(nationality, d.nationality),
         owner = coalesce(owner, d.owner), tracking_url = coalesce(tracking_url, d.tracking_url) where id = p_survivor;
  update public.vessels set merged_into = p_survivor where id = p_duplicate;
  perform set_config('app.master_change_apply', '', true);
  insert into public.vessel_merge_audit (tenant_id, survivor_id, merged_id, merged_name, merged_imo, merged_code, merged_legacy_id, moved, reason)
  values (s.tenant_id, p_survivor, p_duplicate, d.name, d.imo_code, d.code, d.legacy_id, moved, p_reason);
  return moved;
end $$;
revoke all on function public.merge_vessels(uuid, uuid, text) from public, anon;
grant execute on function public.merge_vessels(uuid, uuid, text) to authenticated;

create or replace function public.dedupe_vessels_on_imo(p_reason text default 'Dedupe on IMO') returns int
language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0;
begin
  if not public.is_company_admin(public.auth_tenant_id()) then raise exception 'Only an Admin can dedupe vessels.' using errcode = 'insufficient_privilege'; end if;
  for r in select * from public.vessels_dedupe_preview() loop
    perform public.merge_vessels(r.survivor_id, r.duplicate_id, p_reason); n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.dedupe_vessels_on_imo(text) from public, anon;
grant execute on function public.dedupe_vessels_on_imo(text) to authenticated;
