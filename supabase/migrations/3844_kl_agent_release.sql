-- A second run stops here and changes nothing; 3844_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3844 and signature = '(done)') then raise exception '3844 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3844 (docs/KINETIC_PORTAL_RULES.md, Agent portal, rules 2, 3, 7 and 8, 26 Dec 2026): the agent's bookings with Hold or Release, the freight they collected, and their requests. After 3843.
-- Never returned to an agent: why a booking waits, our prices and costs, the MBL, the line's contract, another agent, a BL number before the BL is issued.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

alter table public.kl_agent_collections add column if not exists amount numeric, add column if not exists currency text, add column if not exists by_agent boolean not null default false;
comment on column public.kl_agent_collections.by_agent is '3844: the agent marked it on the portal, with the amount and the currency';

-- ---------- rule 7: may the agent at the discharge port let the cargo go?
-- Hold: a money line of the release rules is open (the DO lines for an import, the BL lines for the rest), the line's DO is not here, a House BL is missing, not issued or being amended, or the booking is on hold or cancelled.
-- Original: all of that is fine, but an original House BL is still out. Release: nothing is open.
create or replace function public._kl_agent_release(p_booking uuid) returns text language sql stable security definer set search_path to 'public' as $$
  with b as (select x.id, x.direction = 'Import' imp, coalesce(x.cancelled, false) or coalesce(x.voided, false) or coalesce(x.workflow_status, '') in ('Cancelled', 'Hold') stopped from public.bookings x where x.id = p_booking),
  l as materialized (select h.id, h.bl_type, h.status from public.bls h where h.booking_id = p_booking and h.role = 'House' and h.status <> 'Cancelled'),
  r as materialized (select * from public._kl_release_rows(p_booking))
  select case
      when b.stopped or not exists (select 1 from l) or exists (select 1 from l where l.status not in ('Issued', 'Released') or l.bl_type = 'Draft')
        or exists (select 1 from l join public.bl_amendments a on a.bl_id = l.id and a.status = 'Approved')
        or exists (select 1 from r where not r.ok and r.part = 'money' and case when b.imp then r.for_do and not r.pass_do else r.for_bl and not r.pass_bl end)
        or exists (select 1 from r where not r.ok and b.imp and r.key = 'line_do') then 'Hold'
      when case when b.imp then exists (select 1 from r where not r.ok and r.key = 'hbl')
                else exists (select 1 from l where l.bl_type not in ('Surrender', 'Seaway', 'Express') and not exists (select 1 from public.kl_bl_surrenders s where s.bl_id = l.id and s.obl_returned_at is not null)) end then 'Original'
      else 'Release' end from b $$;

-- ---------- rule 8: which end collects the freight, by the same rule as kl_agent_collected
create or replace function public._kl_collect_end(p_booking uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select case when z.port is null or public._kl_we_are_agent_on(b.tenant_id, z.port, coalesce(b.booking_date, public.kl_local_date(b.created_at))) then null when b.direction = 'Import' then 'POL' else 'POD' end
    from public.bookings b cross join lateral (select case when b.direction = 'Import' and public._freight_terms(b.freight_terms) = 'Prepaid' then b.pol when b.direction is distinct from 'Import' and public._freight_terms(b.freight_terms) = 'Collect' then b.pod end port) z
   where b.id = p_booking and not coalesce(b.cancelled, false) and coalesce(b.workflow_status, '') <> 'Cancelled' $$;

-- ---------- bookings (jit off: compiling these small queries takes longer than running them)
create or replace function public._kl_agent_booking_rows(p_ref text default null) returns table(id uuid, etd date, made timestamptz, j jsonb) language sql stable security definer set search_path to 'public' as $$
  with mine as materialized (select r.* from public._kl_agent_rows() r where p_ref is null union all select r.* from public.bookings x cross join lateral public._kl_agent_rows(x.id) r where x.booking_ref = btrim(p_ref) and x.tenant_id = public.auth_tenant_id()),
  ids as materialized (select array(select m.booking_id from mine m) a),
  st as materialized (select s.* from ids, public._kl_stages(public.auth_tenant_id(), ids.a) s where cardinality(ids.a) > 0),
  sees as materialized (select public._kl_portal_money() money)
  select b.id, public.kl_local_date(b.etd), b.created_at, jsonb_build_object(
      'id', b.id, 'ref', b.booking_ref, 'end', case when m.at_pol and m.at_pod then 'Both' when m.at_pol then 'POL' else 'POD' end, 'pol', b.pol, 'pod', b.pod, 'final_place', nullif(btrim(b.final_place_of_discharge), ''), 'vessel', nullif(btrim(b.vessel_name), ''), 'voyage', nullif(btrim(b.voyage_no), ''),
      'etd', public.kl_local_date(b.etd), 'eta', public.kl_local_date(b.eta),
      -- the outside words (src/lib/portalStatus.ts); our own steps do not show
      'status', case when s.status = 'Hold' then 'On hold' when s.status in ('CRO issued', 'Empty out') then 'Booked' when s.status = 'BL approved' then 'Gated in' when s.status = 'BL released' then 'Sailed' when s.status = 'Empty returned' then 'Delivered' else s.status end,
      'on_hold', coalesce(s.status = 'Hold', false),
      'bl_numbers', coalesce((select jsonb_agg(l.bl_number order by l.bl_number) from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status in ('Issued', 'Released') and l.bl_number is not null), '[]'),
      'boxes', t.boxes, 'box_text', t.box_text, 'release', case when m.at_pod then public._kl_agent_release(b.id) end,
      'collect', case when c.e = 'POL' and m.at_pol or c.e = 'POD' and m.at_pod then coalesce((select jsonb_build_object('state', 'Collected', 'on', k.confirmed_on, 'amount', case when sees.money then k.amount end, 'currency', case when sees.money then k.currency end)
          from public.kl_agent_collections k where k.booking_id = b.id and k.undone_at is null order by k.created_at desc limit 1), jsonb_build_object('state', 'To collect', 'on', null, 'amount', null, 'currency', null)) end,
      'closed', coalesce(s.closed, false))
    from mine m join public.bookings b on b.id = m.booking_id left join st s on s.booking_id = b.id cross join sees cross join lateral public._kl_box_text(b.tenant_id, b.id) t cross join lateral (select public._kl_collect_end(b.id) e) c $$;

create or replace function public.kl_agent_bookings() returns jsonb language plpgsql stable security definer set search_path to 'public' set jit to 'off' as $$
begin
  perform public._kl_agent_need();
  return (select coalesce(jsonb_agg(r.j order by r.etd desc nulls first, r.made desc), '[]') from public._kl_agent_booking_rows() r);
end $$;

-- a box may be on another agent's booking by now: only what happened on this booking is told
create or replace function public.kl_agent_booking(p_ref text) returns jsonb language plpgsql stable security definer set search_path to 'public' set jit to 'off' as $$
declare r record; b record;
begin
  perform public._kl_agent_need();
  if nullif(btrim(p_ref), '') is null then return null; end if;
  select * into r from public._kl_agent_booking_rows(p_ref) limit 1;
  if not found then return null; end if;
  select x.id, x.tenant_id, x.shipper, x.consignee into b from public.bookings x where x.id = r.id;
  return r.j || jsonb_build_object('shipper', nullif(btrim(b.shipper), ''), 'consignee', nullif(btrim(b.consignee), ''),
    'containers', (select coalesce(jsonb_agg(jsonb_build_object('no', q.container_no, 'size', q.size_group, 'seal', nullif(btrim(q.seal_no), ''),
          'state', case when v.event = 'gate_in_depot' then 'Empty returned' else public._kl_agent_box_state(case v.event when 'gate_out_depot' then 'empty_out' when 'gate_in_port' then 'full_in' when 'load' then 'on_vessel' when 'ts_load' then 'on_vessel' when 'ts_discharge' then 'in_transshipment' when 'discharge' then 'discharged'
            when 'gate_out_port' then 'full_out' when 'survey_sound' then 'available' when 'survey_damaged' then 'damaged' when 'cancel_pickup' then 'empty_returned' end) end,
          'last_move', public._kl_agent_move_name(v.event), 'last_at', v.at, 'free_left', case when r.j ->> 'end' <> 'POL' then f.free_left end) order by q.container_no), '[]')
        from public._kl_boxes(b.tenant_id, array[b.id]) q left join public._kl_agent_free(b.id) f on f.container_id = q.container_id
        left join lateral (select z.event, z.at from (
            select e.event, e.event_at at, 100 ord from public.container_events e where e.container_id = q.container_id and e.booking_id = b.id and e.cancelled_at is null
              and e.event in ('gate_out_depot', 'gate_in_port', 'load', 'ts_load', 'ts_discharge', 'discharge', 'gate_out_port', 'gate_in_depot', 'survey_sound', 'survey_damaged', 'cancel_pickup')
            -- dates that staff typed on the booking
            union all select k.event, (q.d ->> k.d)::date::timestamp at time zone 'Asia/Kolkata', k.ord from (values ('gate_out', 'gate_out_depot', 1), ('gate_in', 'gate_in_port', 2), ('vessel_sailed', 'load', 3), ('discharge', 'discharge', 4), ('delivery', 'gate_out_port', 5), ('empty_return', 'gate_in_depot', 6)) k(d, event, ord) where q.d ? k.d) z
          order by public.kl_local_date(z.at) desc, z.ord desc, z.at desc limit 1) v on true),
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'name', d.name, 'sent_at', d.sent_at) order by d.kind, d.name), '[]') from public._kl_agent_docs() d
              where d.booking_id = b.id or d.kind = 'TDR' and exists (select 1 from public.kl_tdrs t cross join jsonb_array_elements(t.rows) y where t.id = d.tdr_id and y ->> 'booking_id' = b.id::text)));
end $$;

-- the file behind an id of kl_agent_tdrs, kl_agent_booking or kl_agent_soas, for the download function, which asks through kl_agent_doc_file (3841)
create or replace function public._kl_agent_doc_file(p_id uuid) returns table(tenant_id uuid, storage_path text, file_name text) language sql stable security definer set search_path to 'public' as $$
  select d.tenant_id, d.storage_path, d.name from public._kl_agent_docs() d where d.id = p_id
  union all select s.tenant_id, case when s.id = p_id then s.storage_path else s.our_path end, case when s.id = p_id then s.file_name else s.our_file_name end from public.kl_agent_soa_files s
   where p_id in (s.id, s.our_doc_id) and s.tenant_id = public.auth_tenant_id() and s.agent_id = public._kl_agent_writer() and public.portal_role_can('accounts') and s.replaced_at is null $$;

-- ---------- the agent collected the freight
create or replace function public.kl_agent_collect(p_ref text, p_amount numeric, p_currency text, p_on date, p_note text default null) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_agent uuid := public._kl_agent_need(); v_t uuid := public.auth_tenant_id(); m record; v_ref text; v_end text; v_id uuid; v_me text; v_name text; v_cur text := upper(btrim(coalesce(p_currency, '')));
begin
  if not public.portal_role_can('requests') then raise exception 'Your login cannot do this. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  select r.*, x.booking_ref ref into m from public.bookings x cross join lateral public._kl_agent_rows(x.id) r where x.booking_ref = btrim(p_ref) and x.tenant_id = v_t limit 1;
  if not found then raise exception 'That booking was not found.' using errcode = 'no_data_found'; end if;
  v_ref := m.ref; v_end := public._kl_collect_end(m.booking_id);
  if v_end is null or not (v_end = 'POL' and m.at_pol or v_end = 'POD' and m.at_pod) then raise exception 'You do not collect the freight of %.', v_ref using errcode = 'restrict_violation'; end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1e10 or p_amount = 'NaN' then raise exception 'Type the amount you collected.' using errcode = 'check_violation'; end if;
  if p_amount <> round(p_amount, 2) then raise exception 'Type the amount with two decimals at most.' using errcode = 'check_violation'; end if;
  if v_cur !~ '^[A-Z]{3}$' then raise exception 'Choose the currency.' using errcode = 'check_violation'; end if;
  if p_on is null then raise exception 'Give the day you collected it.' using errcode = 'check_violation'; end if;
  if p_on > (now() at time zone 'Asia/Tokyo')::date then raise exception 'The day you collected it cannot be in the future.' using errcode = 'check_violation'; end if; -- ports east of us have the new day before we do
  if length(p_note) > 500 then raise exception 'Keep the note under 500 characters.' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtextextended('kl_release:' || m.booking_id::text, 0)); -- the same lock as the staff button
  if exists (select 1 from public.kl_agent_collections a where a.booking_id = m.booking_id and a.undone_at is null) then raise exception 'The freight of % is marked as collected already.', v_ref using errcode = 'restrict_violation'; end if;
  select coalesce(nullif(btrim(p.name), ''), p.email, 'Agent') into v_me from public.profiles p where p.id = auth.uid();
  select a.name into v_name from public.agents a where a.id = v_agent;
  insert into public.kl_agent_collections (tenant_id, booking_id, agent_name, confirmed_on, note, created_by, created_by_name, amount, currency, by_agent)
  values (v_t, m.booking_id, v_name, p_on, nullif(btrim(p_note), ''), auth.uid(), v_me, p_amount, v_cur, true) returning id into v_id;
  perform public._portal_note_agent(v_t, v_agent, auth.uid(), 'Marked the freight as collected', v_ref);
  perform public._kl_agent_tell_staff('Freight collected: ' || v_ref, v_name || ' collected the freight of ' || v_ref || ' on ' || public._day(p_on) || '. The release rules count it from now.', '/nvocc/' || v_ref);
  return v_id;
end $$;
select pg_temp.swap(3844, 'public.kl_agent_collection_list(uuid,uuid)', $a$'by', a.created_by_name,$a$, $b$'by', a.created_by_name, 'amount', a.amount, 'currency', a.currency, 'by_agent', a.by_agent, /* 3844 */$b$);

-- ---------- requests of the agent's office
-- a booking an agent asks for: one of the ports is theirs, and staff pick the customer. Which way the cargo goes follows from the ports
select pg_temp.swap(3844, 'public.kl_portal_request_booking(jsonb)', $a$v_id uuid; v_p jsonb := public.kl_portal_clean(p_payload);$a$, $b$v_id uuid; v_p jsonb := public.kl_portal_clean(p_payload); v_ports text[]; v_agent uuid; /* 3844 */$b$);
select pg_temp.swap(3844, 'public.kl_portal_request_booking(jsonb)', $a$  if coalesce(nullif(v_p->>'containerQty', '')::int, 0) < 1$a$, $b$  if v_kind = 'agent' then /* 3844 */
    v_agent := public._kl_agent_need(); v_ports := public._kl_agent_ports(v_agent);
    if not (public._kl_agent_port_in(v_p->>'pol', v_ports) or public._kl_agent_port_in(v_p->>'pod', v_ports)) then raise exception 'One of the two ports must be yours: %.', coalesce(nullif(array_to_string(v_ports, ', '), ''), 'no port is set for your office') using errcode = 'check_violation'; end if;
    if public._kl_port_key(v_p->>'pol') = public._kl_port_key(v_p->>'pod') then raise exception 'The load port and the discharge port are the same.' using errcode = 'check_violation'; end if;
    v_p := (v_p - 'bookingPartyName') || jsonb_build_object('direction', case when public.bk_port_is_indian(v_p->>'pod') is distinct from false and (public._kl_agent_port_in(v_p->>'pol', v_ports) or public.bk_port_is_indian(v_p->>'pol') is false) then 'Import' else 'Export' end);
  end if;
  if coalesce(nullif(v_p->>'containerQty', '')::int, 0) < 1$b$);
select pg_temp.swap(3844, 'public.kl_portal_request_booking(jsonb)', $a$jsonb_build_object('bookingRequestId', v_id, 'kl_portal', true, 'portal_kind', v_kind)$a$, $b$jsonb_build_object('bookingRequestId', v_id, 'kl_portal', true, 'portal_kind', v_kind) || case when v_agent is null then '{}' else jsonb_build_object('agent_id', v_agent, 'agent', (select a.name from public.agents a where a.id = v_agent)) end /* 3844 */$b$);
select pg_temp.swap(3844, 'public.notify_new_booking_request()', $a$(select display_name from public.parties where id = new.party_id), 'a portal user')$a$, $b$(select display_name from public.parties where id = new.party_id), (select 'the agent ' || a.name from public.agents a where a.id = new.agent_id), 'a portal user') /* 3844 */$b$);
-- a row an agent login writes by itself carries its own office and no customer
create or replace function public.tg_kl_agent_booking_request() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if public.portal_kind() = 'agent' then new.agent_id := public._kl_agent_need(); new.party_id := null; new.booking_id := null; new.tenant_id := public.auth_tenant_id(); end if;
  return new;
end $$;
create trigger ab_kl_agent_booking_request before insert on public.booking_requests for each row execute function public.tg_kl_agent_booking_request();

create or replace function public.kl_agent_request_set_party(p_request uuid, p_party uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare r public.booking_requests%rowtype; v_t uuid := public.auth_tenant_id(); v_name text;
begin
  if not public.kl_on() or public._portal_fenced() or not (public.is_admin() or public.can('kl.portal_requests.use')) then raise exception 'You do not have access to portal requests.' using errcode = 'insufficient_privilege'; end if;
  select * into r from public.booking_requests x where x.id = p_request and x.tenant_id = v_t and x.agent_id is not null for update;
  if not found then raise exception 'That booking request was not found.' using errcode = 'no_data_found'; end if;
  if r.status not in ('Submitted', 'Under review') then raise exception 'This request is decided already.' using errcode = 'restrict_violation'; end if;
  select coalesce(nullif(btrim(p.display_name), ''), p.legal_name) into v_name from public.parties p where p.id = p_party and p.tenant_id = v_t and p.status = 'Active';
  if v_name is null then raise exception 'Choose an active customer.' using errcode = 'no_data_found'; end if;
  update public.booking_requests set party_id = p_party where id = r.id;
  update public.approvals set payload = payload || jsonb_build_object('customer', v_name) where entity_type = 'booking_request' and entity_id = r.id::text and tenant_id = v_t and status = 'Pending';
end $$;

select pg_temp.swap(3844, 'public.approve_booking_request(uuid,text)', $a$  v_p     jsonb;
begin$a$, $b$  v_p     jsonb;
  v_ports text[]; v_at_pol boolean := false; v_at_pod boolean := false; v_cross boolean := false; /* 3844 */
begin$b$);
select pg_temp.swap(3844, 'public.approve_booking_request(uuid,text)', $a$  v_ref := public.allocate_booking_ref();$a$, $b$  if v_req.agent_id is not null then /* 3844: the agent who asked is the agent at their port */
    v_ports := public._kl_agent_ports(v_req.agent_id);
    v_at_pol := public._kl_agent_port_in(v_p->>'pol', v_ports); v_at_pod := public._kl_agent_port_in(v_p->>'pod', v_ports);
    if not (v_at_pol or v_at_pod) then raise exception 'Neither port of this request belongs to the agent any more. Set the ports on the agent''s record first.' using errcode = 'restrict_violation'; end if;
    v_cross := public.bk_port_is_indian(v_p->>'pol') is false and public.bk_port_is_indian(v_p->>'pod') is false;
  end if;
  v_ref := public.allocate_booking_ref();$b$);
select pg_temp.swap(3844, 'public.approve_booking_request(uuid,text)', $a$  if coalesce(trim(v_req.party_id::text), '') = '' or$a$, $b$  if v_req.agent_id is not null and v_req.party_id is null then raise exception 'Choose the customer of this booking first.' using errcode = 'restrict_violation'; end if; /* 3844 */
  if coalesce(trim(v_req.party_id::text), '') = '' or$b$);
select pg_temp.swap(3844, 'public.approve_booking_request(uuid,text)', $a$    cancelled, workflow_status
  ) values ($a$, $b$    cancelled, workflow_status, origin_agent_id, pod_agent_id, cross_trade, hazmat_status /* 3844 */
  ) values ($b$);
select pg_temp.swap(3844, 'public.approve_booking_request(uuid,text)', $a$    false, 'Booked'
$a$, $b$    false, 'Booked', case when v_at_pol then v_req.agent_id::text end, case when v_at_pod then v_req.agent_id end, v_cross, case when v_p->>'hazardous' = 'true' then 'Haz' else 'Non-Haz' end
$b$);
-- the form does not ask for the weight, and a booking cannot be saved without one
select pg_temp.swap(3844, 'public.approve_booking_request(uuid,text)', $a$    nullif(v_p->>'grossWeightKg', '')::numeric,$a$, $b$    coalesce(nullif(v_p->>'grossWeightKg', '')::numeric, 0),$b$);

-- a BL change: on their own booking, in words
select pg_temp.swap(3844, 'public.kl_portal_request(text,uuid,jsonb,text)', $a$  if pg_column_size(p_payload) > 50000$a$, $b$  if v_kind = 'agent' then perform public._kl_agent_need(); end if; /* 3844 */
  if p_type = 'hbl_change' then
    if p_booking is null then raise exception 'Choose the booking.' using errcode = 'check_violation'; end if;
    if length(btrim(coalesce(p_payload ->> 'note', ''))) < 5 then raise exception 'Type what should change on the BL.' using errcode = 'check_violation'; end if;
    if length(btrim(p_payload ->> 'note')) > 2000 then raise exception 'Keep it under 2000 characters.' using errcode = 'check_violation'; end if;
    if public._kl_closed(p_booking) or exists (select 1 from public.bookings x where x.id = p_booking and x.cancelled) then raise exception 'This booking is closed.' using errcode = 'restrict_violation'; end if;
  end if;
  if pg_column_size(p_payload) > 50000$b$);
select pg_temp.swap(3844, 'public.kl_portal_request(text,uuid,jsonb,text)', $a$initcap(replace(p_type, '_', ' ')) || ' from the '$a$, $b$case when p_type = 'hbl_change' then 'BL change' else initcap(replace(p_type, '_', ' ')) end /* 3844 */ || ' from the '$b$);
select pg_temp.swap(3844, 'public.tg_portal_request_decided()', $a$  v_what := initcap(replace(substr(new.entity_type, 8), '_', ' ')) ||$a$, $b$  v_what := case when new.entity_type = 'portal_hbl_change' then 'BL change' else initcap(replace(substr(new.entity_type, 8), '_', ' ')) end /* 3844 */ ||$b$);
select pg_temp.swap(3844, 'public.tg_portal_request_decided()', $a$when 'bl_change' then 'bl-requests'$a$, $b$when 'bl_change' then case when v_kind = 'agent' then 'requests' else 'bl-requests' end /* 3844 */$b$);
select pg_temp.swap(3844, 'public.enqueue_notification(uuid,text,uuid,text,text,text,text)', $a$      v_page := '';
    end if;$a$, $b$      v_page := '';
    end if;
    if v_page = 'bookings/new' and public.kl_tenant(p_tenant) then v_page := 'requests'; end if; /* 3844: the agent's page */$b$);

create or replace function public.kl_agent_requests() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_agent uuid := public._kl_agent_need(); v_t uuid := public.auth_tenant_id();
begin
  if public._kl_agent_gate_only() then raise exception 'Your login is for gate moves only. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  return (select coalesce(jsonb_agg(x.j order by x.at desc), '[]') from (
    select a.requested_at at, jsonb_build_object('id', a.id, 'kind', k.kind, 'ref', (select b.booking_ref from public.bookings b where b.id = coalesce(r.booking_id, a.booking_id) and b.id in (select public._kl_agent_mine())),
        'summary', case when k.kind = 'booking' then concat_ws(', ', concat_ws(' x ', r.payload ->> 'containerQty', r.payload ->> 'containerType'), concat_ws(' to ', r.payload ->> 'pol', r.payload ->> 'pod'), nullif(btrim(r.payload ->> 'commodity'), ''), nullif(btrim(r.payload ->> 'customerName'), '')) else a.payload ->> 'note' end,
        'status', case a.status when 'Approved' then 'Accepted' when 'Rejected' then 'Not accepted' else 'Waiting' end, 'reason', case when a.status = 'Rejected' then a.reject_reason end, 'sent_by', a.requested_by, 'sent_at', a.requested_at) j
      from public.approvals a cross join lateral (select case a.entity_type when 'booking_request' then 'booking' else 'bl_change' end kind) k left join public.booking_requests r on a.entity_type = 'booking_request' and r.id::text = a.entity_id and r.tenant_id = v_t
     where a.tenant_id = v_t and (a.entity_type = 'booking_request' and r.agent_id = v_agent or a.entity_type = 'portal_hbl_change' and a.payload ->> 'portal_kind' = 'agent' and a.payload ->> 'agent_id' = v_agent::text)
     order by a.requested_at desc limit 500) x);
end $$;

-- the older request list: an agent does not read which customer we put on their booking
select pg_temp.swap(3844, 'public.kl_portal_my_requests()', $a$a.payload - 'party_id' - 'agent_id'$a$, $b$a.payload - 'party_id' - 'agent_id' - case when public.portal_kind() = 'agent' then array['customer'] else '{}'::text[] end /* 3844 */$b$);

-- ---------- notices of a booking (sailed, new ETA, free days) follow the same rules as the pages: an active agreement, and not a port where we are the agent ourselves
create or replace function public._kl_agent_told(p_tenant uuid, p_agent uuid, p_pod text, p_day date) returns uuid language sql stable security definer set search_path to 'public' as $$
  select case when not public._agent_portal_on(p_tenant) or public._kl_agent_agreement(p_agent) is not null and not public._kl_we_are_agent_on(p_tenant, p_pod, p_day) then p_agent end $$;
select pg_temp.swap(3844, 'public.tg_portal_booking_eta()', 'v_party, new.pod_agent_id,', 'v_party, public._kl_agent_told(new.tenant_id, new.pod_agent_id, new.pod, coalesce(new.booking_date, public.kl_local_date(new.created_at))) /* 3844 */,', 2);
select pg_temp.swap(3844, 'public.portal_free_day_alerts()', 'public.try_uuid(x.booking_party_id) party, x.pod_agent_id', 'public.try_uuid(x.booking_party_id) party, public._kl_agent_told(t.id, x.pod_agent_id, x.pod, coalesce(x.booking_date, public.kl_local_date(x.created_at))) pod_agent_id /* 3844 */');

revoke all on function public._kl_agent_told(uuid, uuid, text, date), public._kl_agent_release(uuid), public._kl_collect_end(uuid), public._kl_agent_booking_rows(text), public._kl_agent_doc_file(uuid), public.tg_kl_agent_booking_request() from public, anon, authenticated;
do $g$ declare s text; begin
  foreach s in array array['kl_agent_bookings()', 'kl_agent_booking(text)', 'kl_agent_collect(text,numeric,text,date,text)', 'kl_agent_request_set_party(uuid,uuid)', 'kl_agent_requests()'] loop
    execute format('revoke all on function public.%s from public, anon', s); execute format('grant execute on function public.%s to authenticated', s);
  end loop;
end $g$;
insert into public._functions_before (migration, signature, body) values (3844, '(done)', 'select 1');
notify pgrst, 'reload schema';
