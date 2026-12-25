/* Siddharth, 24 Dec: "Read the delivery order on upload. It fills DO validity, free days and containers, and warns if the DO belongs to another booking." The browser reads the file; do_check says what to look at,
   and do_apply writes only what the person pressed Save on. */
create or replace function public.do_check(p_ff uuid, p_mbl text, p_hbl text, p_boxes text[] default '{}') returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_w text[] := '{}'; v_m text := public._bl_tight(p_mbl); v_h text := public._bl_tight(p_hbl); v_bx text[]; v_mine text[]; v_ref text; v_ok boolean; v_hit int; v_wrong boolean := false;
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public.can_read_ff() then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select coalesce(array_agg(distinct public._bl_tight(x)), '{}') into v_bx from unnest(coalesce(p_boxes, '{}')) x where length(public._bl_tight(x)) = 11;
  select coalesce(array_agg(public._bl_tight(container_no)) filter (where public._bl_tight(container_no) is not null), '{}') into v_mine from public.ff_containers where ff_shipment_id = s.id;
  select count(*) into v_hit from unnest(v_bx) x where x = any (v_mine);
  v_ok := coalesce(v_m in (public._bl_tight(s.mbl_no), public._bl_tight(s.hbl_no)), false) or coalesce(v_h in (public._bl_tight(s.mbl_no), public._bl_tight(s.hbl_no)), false);
  if not v_ok then
    select f.ref into v_ref from public.ff_shipments f where f.tenant_id = s.tenant_id and f.deleted_at is null and f.id <> s.id and f.parent_id is distinct from s.id and s.parent_id is distinct from f.id
       and (length(v_m) >= 6 and v_m in (public._bl_tight(f.mbl_no), public._bl_tight(f.hbl_no)) or length(v_h) >= 6 and v_h in (public._bl_tight(f.mbl_no), public._bl_tight(f.hbl_no))) order by f.parent_id nulls first limit 1;
    if v_ref is null and v_hit = 0 and cardinality(v_bx) > 0 then
      select f.ref into v_ref from public.ff_containers c join public.ff_shipments f on f.id = c.ff_shipment_id where f.tenant_id = s.tenant_id and f.deleted_at is null and f.id <> s.id and public._bl_tight(c.container_no) = any (v_bx) group by f.ref, f.created_at order by count(*) desc, f.created_at desc limit 1;
    end if;
    if v_ref is not null then v_wrong := true; v_w := v_w || format('This DO belongs to booking %s, not to %s%s.', v_ref, s.ref, case when p_mbl is not null then ' (BL ' || p_mbl || ')' else '' end);
    elsif (v_m is not null or v_h is not null) and (s.mbl_no is not null or s.hbl_no is not null) then
      v_wrong := v_hit = 0 and cardinality(v_mine) > 0; v_w := v_w || format('The DO is for BL %s; this booking''s is %s.', concat_ws(' / ', p_mbl, p_hbl), concat_ws(' / ', s.mbl_no, s.hbl_no));
    elsif cardinality(v_bx) > 0 and cardinality(v_mine) > 0 and v_hit = 0 then v_wrong := true; v_w := v_w || 'None of the containers on the DO is on this booking.'::text; end if;
  end if;
  return jsonb_build_object('ref', s.ref, 'warnings', to_jsonb(v_w), 'wrong', v_wrong, 'valid', s.do_valid_upto, 'free_days', s.free_days, 'inland', public.ff_fpod_differs(s.fpod, s.destination),
    'discharged', (select min(discharged_on) from public.ff_containers where ff_shipment_id = s.id and discharged_on <= (now() at time zone 'Asia/Kolkata')::date),
    'add', to_jsonb(array(select x from unnest(v_bx) x where not x = any (v_mine) order by 1)), 'not_on_do', to_jsonb(case when cardinality(v_bx) = 0 then '{}'::text[] else array(select x from unnest(v_mine) x where not x = any (v_bx) order by 1) end),
    'may_edit', public.can('rb.shipment.use'), 'may_boxes', public.can('rb.container.use'));
end $$;

create or replace function public.do_apply(p_ff uuid, p_valid date, p_free int, p_boxes jsonb default '[]') returns text language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; b jsonb; v_no text; v_n int := 0; v_said text[] := '{}';
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null for update;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if (p_valid is not null and p_valid is distinct from s.do_valid_upto) or (p_free is not null and p_free is distinct from s.free_days) then
    if not public.can('rb.shipment.use') then raise exception 'You do not have access to change the booking. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege'; end if;
    if p_free is not null and p_free not between 0 and 90 then raise exception 'Free days must be between 0 and 90.' using errcode = 'check_violation'; end if;
    if p_valid is not null and p_valid is distinct from s.do_valid_upto then v_said := v_said || format('DO valid up to %s', to_char(p_valid, 'DD Mon YYYY')); end if;
    if p_free is not null and p_free is distinct from s.free_days then v_said := v_said || format('%s free days', p_free); end if;
    update public.ff_shipments set do_valid_upto = coalesce(p_valid, do_valid_upto), free_days = coalesce(p_free, free_days) where id = s.id;
  end if;
  if jsonb_typeof(p_boxes) = 'array' and jsonb_array_length(p_boxes) > 0 then
    if not public.can('rb.container.use') then raise exception 'You do not have access to change containers. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege'; end if;
    for b in select * from jsonb_array_elements(p_boxes) limit 200 loop
      v_no := public._bl_tight(b ->> 'no'); if length(v_no) <> 11 or v_no !~ '^[A-Z]{4}\d{7}$' or exists (select 1 from public.ff_containers where ff_shipment_id = s.id and public._bl_tight(container_no) = v_no) then continue; end if;
      insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, size_type) values (s.tenant_id, s.id, v_no, nullif(replace(replace(coalesce(b ->> 'type', ''), 'DV', 'GP'), 'DC', 'GP'), '')); v_n := v_n + 1;
    end loop;
    if v_n > 0 then v_said := v_said || format('%s container%s added', v_n, case when v_n = 1 then '' else 's' end); end if;
  end if;
  return case when cardinality(v_said) = 0 then 'The booking already had all of it.' else 'Saved: ' || array_to_string(v_said, ', ') || '.' end;
end $$;
revoke execute on function public.do_check(uuid, text, text, text[]), public.do_apply(uuid, date, int, jsonb) from public, anon;
grant execute on function public.do_check(uuid, text, text, text[]), public.do_apply(uuid, date, int, jsonb) to authenticated;
