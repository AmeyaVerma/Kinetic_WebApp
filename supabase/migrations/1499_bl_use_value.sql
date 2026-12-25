-- 1499 (19 Dec 2026, Siddharth): "if there is a discrepancy, an option to solve it ... should be there".
-- bl_use_value: where the BL is right and the booking is wrong, one press puts the BL's value on the booking (one field), or the seal on one
-- container. Unlike bl_sync_apply (1370), this changes a value that is already there, so it is one field at a time, by a person, and
-- logged in bl_sync_log (source 'use_bl', before and after). Every guard on ff_shipments / ff_containers still runs as the person
-- (key fields after an invoice, closed bookings, tab ticks), so nobody can change through this what they could not change by hand.
-- Needs the BL check tick and the Shipment tab tick (Container tab tick for a seal). Undo: 1499_undo.sql.

create or replace function public.bl_use_value(p_ff uuid, p_field text, p_value text, p_container text default null, p_check uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  s public.ff_shipments%rowtype; v_me text; v_cur text; v_id uuid; v_val text := nullif(trim(coalesce(p_value, '')), ''); v_cid uuid; v_n int;
  allowed text[] := array['hbl_no','mbl_no','vessel_name','voyage_no','port_of_loading','destination','fpod','packages','gross_weight_kg',
                          'net_weight_kg','hbl_freight_terms','mbl_freight_terms','seal_no'];
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_rules_tenant(s.tenant_id) or not public.can('rb.documents.check_bl.use') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not (p_field = any (allowed)) then raise exception 'That field cannot be taken from the BL.' using errcode = 'restrict_violation'; end if;
  if v_val is null then raise exception 'The BL value is empty.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();

  if p_field = 'seal_no' then
    if not public.can('rb.container.use') then raise exception 'You do not have access to change containers. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege'; end if;
    select count(*), (array_agg(id))[1], (array_agg(seal_no))[1] into v_n, v_cid, v_cur from public.ff_containers
     where ff_shipment_id = p_ff and tenant_id = s.tenant_id
       and regexp_replace(upper(coalesce(container_no, '')), '[^A-Z0-9]', '', 'g') = regexp_replace(upper(coalesce(p_container, '')), '[^A-Z0-9]', '', 'g');
    if coalesce(v_n, 0) <> 1 then raise exception 'That container is not in Container info.' using errcode = 'no_data_found'; end if;
    update public.ff_containers set seal_no = v_val where id = v_cid;
    insert into public.bl_sync_log (tenant_id, ff_shipment_id, booking_ref, source, hbl_check_id, before, after, refused, created_by, created_by_name)
    values (s.tenant_id, s.id, s.ref, 'use_bl', p_check, jsonb_build_object('seal_no ' || upper(p_container), v_cur), jsonb_build_object('seal_no ' || upper(p_container), v_val), '{}'::jsonb, auth.uid(), v_me)
    returning id into v_id;
    return jsonb_build_object('log_id', v_id, 'before', v_cur, 'after', v_val);
  end if;

  if not public.can('rb.shipment.use') then raise exception 'You do not have access to change the booking. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege'; end if;
  v_cur := to_jsonb(s) ->> p_field;
  execute format('update public.ff_shipments set %I = $1::%s where id = $2', p_field, case when p_field = 'net_weight_kg' then 'numeric' else 'text' end) using v_val, p_ff;
  insert into public.bl_sync_log (tenant_id, ff_shipment_id, booking_ref, source, hbl_check_id, before, after, refused, created_by, created_by_name)
  values (s.tenant_id, s.id, s.ref, 'use_bl', p_check, jsonb_build_object(p_field, v_cur), jsonb_build_object(p_field, v_val), '{}'::jsonb, auth.uid(), v_me)
  returning id into v_id;
  return jsonb_build_object('log_id', v_id, 'before', v_cur, 'after', v_val);
end $$;
revoke all on function public.bl_use_value(uuid, text, text, text, uuid) from public, anon;
grant execute on function public.bl_use_value(uuid, text, text, text, uuid) to authenticated;
