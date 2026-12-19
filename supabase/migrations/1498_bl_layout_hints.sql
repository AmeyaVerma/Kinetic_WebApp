-- 1498 (19 Dec 2026, Siddharth): "the sync should be automatic, and discrepancies should be available on the documents page beside the
-- document in which there is a discrepancy, if there is a discrepancy, an option to solve it by showing the system where it exists should
-- be there so the system gets smarter at matching things".
-- bl_layout_hints: where a person showed the reader a value on an HBL or MBL. One row per field per BL layout (the issuer's printed
-- heading, layout_key). Every later BL of the same layout reads that place on the page first (blReader.ts), for every booking.
-- Writes only through bl_layout_hint_save / bl_layout_hint_remove (tenant, the BL check tick rb.documents.check_bl.use). Undo: 1498_undo.sql.

create table if not exists public.bl_layout_hints (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  slot text not null check (slot in ('HBL', 'MBL')),
  layout_key text not null,                 -- letters of the BL's top lines (issuer), words with digits left out
  layout_name text,                         -- the same, as printed, for people
  field text not null,                      -- a BL field (consignee, voyage, ...) or 'own' (our details box)
  page int not null default 1 check (page between 1 and 20),
  x0 numeric not null check (x0 between 0 and 1), y0 numeric not null check (y0 between 0 and 1),
  x1 numeric not null check (x1 between 0 and 1), y1 numeric not null check (y1 between 0 and 1),
  sample text,                              -- what was in the box when it was shown
  ff_shipment_id uuid references public.ff_shipments(id) on delete set null,
  check_id uuid,
  uses int not null default 0,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (tenant_id, slot, layout_key, field)
);
alter table public.bl_layout_hints enable row level security;
drop policy if exists "bl layout hints read" on public.bl_layout_hints;
create policy "bl layout hints read" on public.bl_layout_hints for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()));
revoke all on public.bl_layout_hints from anon, authenticated;
grant select on public.bl_layout_hints to authenticated;

create or replace function public.bl_layout_hint_save(p_slot text, p_layout_key text, p_layout_name text, p_field text, p_page int,
  p_box jsonb, p_sample text default null, p_ff uuid default null, p_check uuid default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_me text; v_id uuid;
begin
  if v_t is null or not public.ff_rules_tenant(v_t) or not public.can('rb.documents.check_bl.use') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if p_slot not in ('HBL', 'MBL') then raise exception 'Unknown BL.' using errcode = 'restrict_violation'; end if;
  if nullif(trim(coalesce(p_layout_key, '')), '') is null or nullif(trim(coalesce(p_field, '')), '') is null then raise exception 'Layout and field are needed.' using errcode = 'restrict_violation'; end if;
  if p_ff is not null and not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = v_t) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.bl_layout_hints (tenant_id, slot, layout_key, layout_name, field, page, x0, y0, x1, y1, sample, ff_shipment_id, check_id, created_by_name)
  values (v_t, p_slot, left(trim(p_layout_key), 80), left(p_layout_name, 120), left(trim(p_field), 40), greatest(1, least(20, coalesce(p_page, 1))),
    (p_box ->> 'x0')::numeric, (p_box ->> 'y0')::numeric, (p_box ->> 'x1')::numeric, (p_box ->> 'y1')::numeric, left(p_sample, 600), p_ff, p_check, v_me)
  on conflict (tenant_id, slot, layout_key, field) do update set
    layout_name = excluded.layout_name, page = excluded.page, x0 = excluded.x0, y0 = excluded.y0, x1 = excluded.x1, y1 = excluded.y1,
    sample = excluded.sample, ff_shipment_id = excluded.ff_shipment_id, check_id = excluded.check_id, created_by = auth.uid(),
    created_by_name = excluded.created_by_name, created_at = now()
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.bl_layout_hint_save(text, text, text, text, int, jsonb, text, uuid, uuid) from public, anon;
grant execute on function public.bl_layout_hint_save(text, text, text, text, int, jsonb, text, uuid, uuid) to authenticated;

create or replace function public.bl_layout_hint_used(p_ids uuid[]) returns void language sql security definer set search_path to 'public' as $$
  update public.bl_layout_hints set uses = uses + 1 where id = any (p_ids) and tenant_id = public.auth_tenant_id();
$$;
revoke all on function public.bl_layout_hint_used(uuid[]) from public, anon;
grant execute on function public.bl_layout_hint_used(uuid[]) to authenticated;

create or replace function public.bl_layout_hint_remove(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.can('rb.documents.check_bl.use') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  delete from public.bl_layout_hints where id = p_id and tenant_id = public.auth_tenant_id();
end $$;
revoke all on function public.bl_layout_hint_remove(uuid) from public, anon;
grant execute on function public.bl_layout_hint_remove(uuid) to authenticated;
