-- 2043 (19 Dec 2026, Ameya): "just like we show the system where the content is, we should be able to show it where data is when it cant
-- read so its easier for the system to read". Show where now also works on the SI and the HBL draft (the "SI against HBL draft" check on
-- the Documents tab): the place a person showed for a field that was not found is kept for that file's layout, like 1498 does for HBLs and
-- MBLs, so every later SI or HBL draft printed the same way is read there first. Fields are kept as "cmp:<field>" (cmp:Shipper, ...).
-- Only the list of allowed documents changes; HBL and MBL places, the read policy and the grants stay as 1498 left them.
-- APPLIED on live 19 Dec 2026, 11:40pm IST (Ameya: "Merge and apply"). Undo: 2043_undo.sql. Proof: 2043_proof.sql.

alter table public.bl_layout_hints drop constraint if exists bl_layout_hints_slot_check;
alter table public.bl_layout_hints add constraint bl_layout_hints_slot_check check (slot in ('HBL', 'MBL', 'SI', 'HBL_DRAFT'));

create or replace function public.bl_layout_hint_save(p_slot text, p_layout_key text, p_layout_name text, p_field text, p_page int,
  p_box jsonb, p_sample text default null, p_ff uuid default null, p_check uuid default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_me text; v_id uuid;
begin
  if v_t is null or not public.ff_rules_tenant(v_t) or not public.can('rb.documents.check_bl.use') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if p_slot not in ('HBL', 'MBL', 'SI', 'HBL_DRAFT') then raise exception 'Unknown BL.' using errcode = 'restrict_violation'; end if;
  -- the SI and the HBL draft keep only compare fields
  if p_slot in ('SI', 'HBL_DRAFT') and coalesce(p_field, '') not like 'cmp:%' then raise exception 'Unknown field.' using errcode = 'restrict_violation'; end if;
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
