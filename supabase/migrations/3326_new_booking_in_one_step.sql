-- 3326 (RKS audit F70). A new RKS booking is saved in one step: the booking, its number of containers, the containers, the received date, the gate-in cut-off, the
-- customer's reference, the note and the rates are all in, or none is. Before, one mistyped container number dropped every typed number after the booking existed.
-- SECURITY INVOKER on purpose: the row rules and every check see the person who books, exactly as when the screen wrote the rows one by one.
create or replace function public.rks_new_booking(p_row jsonb, p_more jsonb) returns table (id uuid, ref text) language plpgsql set search_path to 'public' as $$
declare v_cols text; v_id uuid; v_ref text; v_n int; c jsonb; v_code text := case when p_row ->> 'booking_type' = 'Import' then 'imp_request' else 'exp_request' end;
begin
  if not public.ff_rules_tenant(public.auth_tenant_id()) then raise exception 'Not available for this company.' using errcode = 'insufficient_privilege'; end if;
  v_n := coalesce(jsonb_array_length(p_more -> 'containers'), 0);
  if v_n > 0 then p_row := p_row || jsonb_build_object('number_of_containers', v_n::text); end if;
  if nullif(p_more ->> 'cutoff', '') is not null then p_row := p_row || jsonb_build_object('planned_cy_cutoff', p_more ->> 'cutoff'); end if;
  if nullif(p_more ->> 'customer_reference', '') is not null then p_row := p_row || jsonb_build_object('customer_reference', p_more ->> 'customer_reference'); end if;
  p_row := p_row - 'id' || jsonb_build_object('tenant_id', public.auth_tenant_id());
  select string_agg(format('%I', a.attname), ', ') into v_cols from pg_attribute a where a.attrelid = 'public.ff_shipments'::regclass and a.attnum > 0 and not a.attisdropped and p_row ? a.attname::text;
  execute format('insert into public.ff_shipments (%1$s) select %1$s from jsonb_populate_record(null::public.ff_shipments, $1) returning id, ref', v_cols) into v_id, v_ref using p_row;
  for c in select * from jsonb_array_elements(coalesce(p_more -> 'containers', '[]'::jsonb)) loop
    insert into public.ff_containers (ff_shipment_id, container_no, size_type) values (v_id, nullif(upper(btrim(c ->> 'no')), ''), nullif(btrim(c ->> 'type'), ''));
  end loop;
  if nullif(p_more ->> 'received_on', '') is not null then
    -- the booking's own trigger has already ticked this step with today's date, so its present version goes along (version 0 was refused before)
    perform public.save_ff_step(v_id, v_code, (p_more ->> 'received_on')::date, null, coalesce((select d.version from public.ff_step_dates d where d.ff_shipment_id = v_id and d.step_code = v_code), 0), '{}'::jsonb);
  end if;
  if nullif(btrim(coalesce(p_more ->> 'note', '')), '') is not null then perform public.add_record_comment('ff_shipments', v_id, btrim(p_more ->> 'note'), '{}'::uuid[]); end if;
  if coalesce(jsonb_array_length(p_more -> 'rates'), 0) > 0 then perform public.save_agent_rates(v_id, p_more -> 'rates', null); end if;
  return query select v_id, v_ref;
end $$;
revoke all on function public.rks_new_booking(jsonb, jsonb) from public, anon;
grant execute on function public.rks_new_booking(jsonb, jsonb) to authenticated;
