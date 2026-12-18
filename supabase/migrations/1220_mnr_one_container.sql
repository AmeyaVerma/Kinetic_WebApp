-- 1220 (MNR panel M2, Siddharth 16 Dec): the "One container" panel.
--   1. ff_containers: return_depot, transporter, damage (null = not said), depot_remark, eir_file ({path,name,type,size}), photos (list of the same).
--   2. lines.export_free_days_pol (blank = no export clock at POL).
--   3. Private bucket container-files, <company id>/<booking id>/<container id>/<file>; the company's staff read and upload, never customers or agents.
--   4. set_ff_container_mnr(p_ff, p_container, p_patch): any staff of the booking's company (like 1212), closed booking refused,
--      only the listed keys, files must sit under that container's own folder. Damage turning to yes notifies the company's Admins
--      (no amount is worked out). Writes use the app.container_dates flag so the table guard lets it through, as 1212 does.
-- Dates still go through set_ff_container_dates. Undo: 1220_undo.sql.

alter table public.ff_containers
  add column if not exists return_depot text,
  add column if not exists transporter text,
  add column if not exists damage boolean,
  add column if not exists depot_remark text,
  add column if not exists eir_file jsonb,
  add column if not exists photos jsonb not null default '[]'::jsonb;

alter table public.lines add column if not exists export_free_days_pol integer;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'lines_export_free_days_pol_chk') then
    alter table public.lines add constraint lines_export_free_days_pol_chk check (export_free_days_pol is null or export_free_days_pol between 0 and 365);
  end if;
end $$;

insert into storage.buckets (id, name, public, file_size_limit)
values ('container-files', 'container-files', false, 10485760)
on conflict (id) do nothing;
drop policy if exists "container-files read" on storage.objects;
create policy "container-files read" on storage.objects for select to authenticated
  using (bucket_id = 'container-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.auth_role()) not in ('customer', 'agent'));
drop policy if exists "container-files insert" on storage.objects;
create policy "container-files insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'container-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.auth_role()) not in ('customer', 'agent'));
drop policy if exists "container-files delete" on storage.objects;
create policy "container-files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'container-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.auth_role()) not in ('customer', 'agent'));

create or replace function public.set_ff_container_mnr(p_ff uuid, p_container uuid, p_patch jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare s public.ff_shipments%rowtype; c public.ff_containers%rowtype; k text; v_prefix text; f jsonb; v_photos jsonb := '[]'::jsonb; v_ten uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or public.auth_role() is null or public.auth_role() in ('customer', 'agent') then
    raise exception 'Only company staff can change container details.' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then raise exception 'Nothing to save.' using errcode = 'invalid_parameter_value'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('return_depot', 'transporter', 'damage', 'depot_remark', 'eir_file', 'photos') then
      raise exception 'Unknown container field.' using errcode = 'restrict_violation';
    end if;
  end loop;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = v_ten and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(s.lc_closed, false) then raise exception 'A closed booking cannot be changed.' using errcode = 'restrict_violation'; end if;
  select * into c from public.ff_containers where id = p_container and ff_shipment_id = p_ff and tenant_id = v_ten;
  if not found then raise exception 'That container does not exist. Reload the booking.' using errcode = 'no_data_found'; end if;
  v_prefix := v_ten::text || '/' || p_ff::text || '/' || p_container::text || '/';
  if p_patch ? 'eir_file' and jsonb_typeof(p_patch -> 'eir_file') = 'object' and left(p_patch -> 'eir_file' ->> 'path', length(v_prefix)) <> v_prefix then
    raise exception 'That file is not in this container''s folder.' using errcode = 'invalid_parameter_value';
  end if;
  if p_patch ? 'photos' then
    if jsonb_typeof(p_patch -> 'photos') <> 'array' or jsonb_array_length(p_patch -> 'photos') > 12 then raise exception 'Up to 12 photos per container.' using errcode = 'invalid_parameter_value'; end if;
    for f in select * from jsonb_array_elements(p_patch -> 'photos') loop
      if left(f ->> 'path', length(v_prefix)) <> v_prefix then raise exception 'That photo is not in this container''s folder.' using errcode = 'invalid_parameter_value'; end if;
      v_photos := v_photos || jsonb_build_array(jsonb_build_object('path', f ->> 'path', 'name', f ->> 'name', 'type', f ->> 'type', 'size', f -> 'size'));
    end loop;
  end if;
  perform set_config('app.container_dates', '1', true);
  update public.ff_containers set
    return_depot = case when p_patch ? 'return_depot' then nullif(btrim(p_patch ->> 'return_depot'), '') else return_depot end,
    transporter  = case when p_patch ? 'transporter'  then nullif(btrim(p_patch ->> 'transporter'), '')  else transporter end,
    depot_remark = case when p_patch ? 'depot_remark' then nullif(btrim(p_patch ->> 'depot_remark'), '') else depot_remark end,
    damage       = case when p_patch ? 'damage'       then (p_patch ->> 'damage')::boolean else damage end,
    eir_file     = case when p_patch ? 'eir_file'     then case when jsonb_typeof(p_patch -> 'eir_file') = 'object' then jsonb_build_object('path', p_patch -> 'eir_file' ->> 'path', 'name', p_patch -> 'eir_file' ->> 'name', 'type', p_patch -> 'eir_file' ->> 'type', 'size', p_patch -> 'eir_file' -> 'size') else null end else eir_file end,
    photos       = case when p_patch ? 'photos'       then v_photos else photos end
   where id = p_container;
  perform set_config('app.container_dates', '', true);
  if p_patch ? 'damage' and (p_patch ->> 'damage')::boolean is true and c.damage is distinct from true then
    perform public.notify_admins(v_ten, 'container_damage', 'Damage reported on ' || coalesce(c.container_no, 'a container'),
      s.ref || ': the empty came back with damage. Accounts should expect a repair bill from the line.', '/freight/' || p_ff);
  end if;
end $$;
revoke all on function public.set_ff_container_mnr(uuid, uuid, jsonb) from public, anon;
grant execute on function public.set_ff_container_mnr(uuid, uuid, jsonb) to authenticated;
