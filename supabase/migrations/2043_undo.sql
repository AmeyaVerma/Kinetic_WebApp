-- undo 2043: SI and HBL draft places are removed, then HBL and MBL only again (the save function as 1498 made it)
delete from public.bl_layout_hints where slot in ('SI', 'HBL_DRAFT');
alter table public.bl_layout_hints drop constraint if exists bl_layout_hints_slot_check;
alter table public.bl_layout_hints add constraint bl_layout_hints_slot_check check (slot in ('HBL', 'MBL'));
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
