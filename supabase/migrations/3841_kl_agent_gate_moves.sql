-- A second run stops here and changes nothing; 3841_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3841 and signature = '(done)') then raise exception '3841 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3841 (docs/KINETIC_PORTAL_RULES.md, Agent portal, rules 3 and 4, 26 Dec 2026): the containers an agent sees, and gate moves with the EIR file and photos. After 3840.
-- Staff accept a move in Approvals as before. An empty return or an empty pick-up then also gets its gate EIR (kl_gate_eirs) with the agent's files; those files stay in ff-doc-files under <company>/agent-eir/, and say so ("bucket").
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
do $x$ begin
  if not exists (select 1 from public._functions_before where migration = 3840 and signature = '(done)') then raise exception '3841: run 3840 first. Nothing was changed.'; end if;
end $x$;
insert into public._functions_before (migration, signature, body)
select 3841, p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('kl_agent_boxes_at_my_port', 'kl_agent_report_gate_move') on conflict do nothing;

-- ---------- the containers: those on the agent's own bookings, and the empties in a depot at their ports. A box on or kept for somebody else's booking is never in it
create or replace function public._kl_agent_box_rows() returns table(container_id uuid, container_no text, size_group text, fleet_status text, port text, depot text, booking_id uuid, at_end text, last_event_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  with me as materialized (select public._kl_agent_now() a, public.auth_tenant_id() t),
  mine as materialized (select r.booking_id, case when r.at_pol and r.at_pod then 'Both' when r.at_pol then 'POL' else 'POD' end e from public._kl_agent_rows() r),
  p as materialized (select public._kl_agent_ports(me.a) ports from me)
  select c.id, c.container_no, public.kl_size_group(c.size, c.container_type), c.fleet_status, nullif(btrim(coalesce(c.current_port, '')), ''),
         case when coalesce(c.held_from_status, c.fleet_status) in ('available', 'empty_returned', 'damaged') then (select d.name from public.empty_depots d where d.id = c.current_depot_id) end, m.booking_id, m.e, c.last_event_at
    from me cross join p join public.containers c on c.tenant_id = me.t
    left join lateral (select bc.booking_id from public.booking_containers bc where bc.container_id = c.id and bc.released_at is null) o on true
    left join mine m on m.booking_id = coalesce(c.current_booking_id, o.booking_id)
   where me.a is not null and coalesce(c.fleet_status, '') not in ('off_hire', 'total_loss', 'leased_out')
     and case when coalesce(c.current_booking_id, o.booking_id) is not null then m.booking_id is not null
              else coalesce(c.held_from_status, c.fleet_status) in ('available', 'empty_returned', 'damaged') and public._kl_agent_port_in(c.current_port, p.ports) end $$;

-- the last answer to a move of this box, for the whole office: what waits, or why the last one was not accepted. A refusal goes away with a newer answer, or once another move of the box was recorded
create or replace function public._kl_agent_box_note(p_box uuid) returns table(pending boolean, note text) language sql stable security definer set search_path to 'public' as $$
  select x.status = 'Pending', case x.status when 'Pending' then x.payload ->> 'not_matched' when 'Rejected' then 'Not accepted' || coalesce(': ' || nullif(btrim(x.reject_reason), ''), '') end
    from (select a.* from public.approvals a where a.entity_type = 'portal_gate_event' and a.tenant_id = public.auth_tenant_id() and a.payload ->> 'container_id' = p_box::text and a.payload ->> 'agent_id' = public._kl_agent_now()::text
           order by a.status = 'Pending' desc, a.requested_at desc limit 1) x
   where x.status = 'Pending' or x.status = 'Rejected' and not exists (select 1 from public.container_events e where e.container_id = p_box and e.cancelled_at is null and e.created_at > x.decided_at) $$;

create or replace function public.kl_agent_boxes() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('agent');
  return coalesce((with r as materialized (select * from public._kl_agent_box_rows()),
      f as materialized (select x.booking_id, k.container_id, k.free_left from (select distinct r.booking_id from r where r.booking_id is not null) x cross join lateral public._kl_agent_free(x.booking_id) k)
    select jsonb_agg(jsonb_build_object('id', r.container_id, 'no', r.container_no, 'size', r.size_group, 'state', public._kl_agent_box_state(r.fleet_status), 'port', r.port, 'depot', r.depot, 'ref', b.booking_ref,
        'consignee', nullif(btrim(split_part(coalesce(b.consignee, ''), E'\n', 1)), ''), 'last_move', public._kl_agent_move_name((select e.event from public.container_events e where e.container_id = r.container_id and e.cancelled_at is null order by e.event_at desc limit 1)),
        'last_at', r.last_event_at, 'free_left', f.free_left, 'pending', coalesce(n.pending, false), 'not_matched', n.note) order by r.last_event_at desc nulls last, r.container_no)
      from r left join public.bookings b on b.id = r.booking_id left join f on f.booking_id = r.booking_id and f.container_id = r.container_id left join lateral public._kl_agent_box_note(r.container_id) n on true), '[]'::jsonb);
end $$;
-- the older list, same columns
create or replace function public.kl_agent_boxes_at_my_port()
returns table(container_id uuid, container_no text, size_group text, fleet_status text, fleet_group text, port text, booking_id uuid, booking_ref text, consignee text, last_event text, last_event_at timestamptz, free_left integer, move_pending boolean, move_not_matched boolean)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('agent');
  return query select r.container_id, r.container_no, r.size_group, r.fleet_status, public.kl_fleet_group(r.fleet_status), r.port, b.id, b.booking_ref, split_part(coalesce(b.consignee, ''), E'\n', 1),
      (select e.event from public.container_events e where e.container_id = r.container_id and e.cancelled_at is null order by e.event_at desc limit 1), r.last_event_at,
      (select k.free_left from public._kl_agent_free(b.id) k where k.container_id = r.container_id limit 1), coalesce(n.pending, false), coalesce(not n.pending, false)
    from public._kl_agent_box_rows() r left join public.bookings b on b.id = r.booking_id left join lateral public._kl_agent_box_note(r.container_id) n on true order by r.last_event_at desc nulls last;
end $$;

-- ---------- the files: <company>/agent-eir/<agent>/<uuid>/<file>. An agent login adds to its own folder and reads nothing
create or replace function public.kl_agent_eir_folder_mine(p_name text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public._kl_agent_now() is not null and public.portal_role_can('gate') and split_part(p_name, '/', 1) = public.auth_tenant_id()::text and split_part(p_name, '/', 2) = 'agent-eir'
     and split_part(p_name, '/', 3) = public._kl_agent_now()::text and p_name ~* '^[^/]+/agent-eir/[^/]+/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+\.(pdf|jpe?g|png)$' and position('..' in p_name) = 0, false) $$;
create policy "agent eir files insert" on storage.objects for insert to authenticated with check (bucket_id = 'ff-doc-files' and public.kl_agent_eir_folder_mine(name));
create policy "agent eir files staff read" on storage.objects for select to authenticated using (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = ((select public.auth_tenant_id()))::text and (storage.foldername(name))[2] = 'agent-eir'
  and (select public.is_staff()) and ((select public.kl_gate_eir_reader()) or (select public.can('kl.portal_requests.use'))));
-- whoever accepts gate moves opens these files without the tick for the documents tab
do $p$ declare q text; a text := $a$ARRAY['agents'::text, 'soa'::text, 'fx'::text]$a$; begin
  select pg_get_expr(polqual, polrelid) into q from pg_policy where polrelid = 'storage.objects'::regclass and polname = 'rks tab documents files';
  if q is null or length(q) - length(replace(q, a, '')) <> length(a) then raise exception '3841: the storage rule for the documents tab is not as expected.'; end if;
  insert into public._functions_before (migration, signature, body) values (3841, 'policy rks tab documents files', format('alter policy "rks tab documents files" on storage.objects using (%s)', q));
  execute format('alter policy "rks tab documents files" on storage.objects using (%s)', replace(q, a, $b$ARRAY['agents'::text, 'soa'::text, 'fx'::text, 'agent-eir'::text]$b$));
end $p$;
-- one stored file as we keep it; a plain refusal when it is not there, not a PDF or picture, too big, or not the agent's own
create or replace function public._kl_agent_file(p_file jsonb, p_what text, p_photo boolean) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_path text := p_file ->> 'path'; o record; v_type text; v_size bigint;
begin
  if jsonb_typeof(p_file) is distinct from 'object' or not public.kl_agent_eir_folder_mine(v_path) then raise exception 'Upload the % again.', p_what using errcode = 'check_violation'; end if;
  select x.metadata into o from storage.objects x where x.bucket_id = 'ff-doc-files' and x.name = v_path;
  if not found then raise exception 'The % did not arrive. Upload it again.', p_what using errcode = 'check_violation'; end if;
  v_type := lower(coalesce(o.metadata ->> 'mimetype', '')); v_size := nullif(o.metadata ->> 'size', '')::bigint;
  if v_type not in ('image/jpeg', 'image/png') and (p_photo or v_type <> 'application/pdf') then raise exception 'The % must be a %JPG or PNG file.', p_what, case when p_photo then '' else 'PDF, ' end using errcode = 'check_violation'; end if;
  if v_size is null or v_size < 1 or v_size > 10 * 1024 * 1024 then raise exception 'The % must be a file of up to 10 MB.', p_what using errcode = 'check_violation'; end if;
  return jsonb_build_object('path', v_path, 'name', left(coalesce(nullif(btrim(p_file ->> 'name'), ''), split_part(v_path, '/', 5)), 160), 'type', v_type, 'size', v_size, 'bucket', 'ff-doc-files');
end $$;

-- ---------- sending a move. The same p_id a second time is the same move
create or replace function public.kl_agent_move_send(p_id uuid, p_container_no text, p_event text, p_event_at timestamptz, p_depot_name text, p_condition text, p_files jsonb, p_note text) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_agent uuid; v_no text := upper(regexp_replace(coalesce(p_container_no, ''), '[^A-Za-z0-9]', '', 'g')); r record; b record; v_id uuid; v_clash text; v_port text; v_eir jsonb; v_photos jsonb := '[]'; f jsonb;
        v_depot text := nullif(btrim(p_depot_name), ''); v_damaged boolean := coalesce(p_condition = 'damaged', false) or p_event = 'survey_damaged';
begin
  perform public.kl_portal_check('agent'); perform public.portal_role_require('gate');
  v_agent := public._kl_agent_now();
  if v_agent is null then raise exception 'Your agreement with us is not active. Write us a message.' using errcode = 'insufficient_privilege'; end if;
  if p_id is null then raise exception 'Start the move again.' using errcode = 'check_violation'; end if;
  if coalesce(p_event, '') not in ('gate_out_depot', 'gate_in_port', 'discharge', 'gate_out_port', 'gate_in_depot', 'survey_sound', 'survey_damaged') then raise exception 'Pick the move.' using errcode = 'check_violation'; end if;
  if p_event_at is null then raise exception 'Give the date and time of the move.' using errcode = 'check_violation'; end if;
  if p_event_at > now() + interval '10 minutes' then raise exception 'The time of the move is in the future.' using errcode = 'check_violation'; end if;
  if p_condition is not null and p_condition not in ('sound', 'damaged') then raise exception 'The condition is sound or damaged.' using errcode = 'check_violation'; end if;
  if p_event = 'gate_in_depot' and v_depot is null then raise exception 'Say which depot took the container in.' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtextextended('kl_agent_move:' || v_t || ':' || v_no, 0)); -- two presses, or two colleagues, at once
  select a.id into v_id from public.approvals a where a.tenant_id = v_t and a.entity_type = 'portal_gate_event' and a.payload ->> 'send_id' = p_id::text and a.payload ->> 'agent_id' = v_agent::text;
  if found then return v_id; end if;
  select * into r from public._kl_agent_box_rows() x where x.container_no = v_no;
  if not found then raise exception 'Container % is not on your bookings and not an empty at your port.', coalesce(nullif(v_no, ''), '(no number)') using errcode = 'insufficient_privilege'; end if;
  select x.booking_ref, x.pol, x.pod into b from public.bookings x where x.id = r.booking_id;
  if r.at_end = 'POL' and p_event in ('discharge', 'gate_out_port') or r.at_end = 'POD' and p_event in ('gate_out_depot', 'gate_in_port') then
    raise exception 'That move is at the other port of booking %, so it is not yours to report.', b.booking_ref using errcode = 'check_violation'; end if;
  -- where it happens: the load port or the discharge port of the booking; otherwise where the box stands
  v_port := case when r.booking_id is null then r.port when p_event in ('gate_out_depot', 'gate_in_port') then b.pol when p_event in ('discharge', 'gate_out_port') then b.pod
                 when p_event = 'gate_in_depot' then case r.at_end when 'POL' then b.pol when 'POD' then b.pod else case when r.fleet_status = 'empty_out' then b.pol else b.pod end end else r.port end;
  if exists (select 1 from public.approvals a where a.tenant_id = v_t and a.entity_type = 'portal_gate_event' and a.status = 'Pending' and a.payload ->> 'container_id' = r.container_id::text and a.payload ->> 'event' = p_event) then
    raise exception 'This move of % is already waiting for us.', v_no using errcode = 'unique_violation'; end if;
  -- rule 4: no EIR, no move; photos of a damaged container
  if jsonb_typeof(p_files -> 'eir') = 'object' then v_eir := public._kl_agent_file(p_files -> 'eir', 'EIR', false); end if;
  if v_eir is null and p_event like 'gate\_%' then raise exception 'Attach the EIR. The move does not go without it.' using errcode = 'check_violation'; end if;
  if jsonb_typeof(p_files -> 'photos') = 'array' then
    if jsonb_array_length(p_files -> 'photos') > 30 then raise exception 'Up to 30 photos for one move.' using errcode = 'check_violation'; end if;
    for f in select x from jsonb_array_elements(p_files -> 'photos') x loop v_photos := v_photos || jsonb_build_array(public._kl_agent_file(f, 'photo', true)); end loop;
  end if;
  if v_damaged and jsonb_array_length(v_photos) = 0 then raise exception 'Add photos of the damage.' using errcode = 'check_violation'; end if;
  -- what staff should look at before they accept
  v_clash := nullif(concat_ws('. ', case when not exists (select 1 from public.container_status_transitions t where t.event = p_event and t.from_status = coalesce(r.fleet_status, 'new')) then 'We have the container as ' || public._kl_box_words(coalesce(r.fleet_status, 'new'))
                                         when exists (select 1 from public.container_events e where e.container_id = r.container_id and e.cancelled_at is null and e.event_at > p_event_at) then 'A later move is already recorded' end,
                                    case when p_event = 'gate_out_depot' and r.booking_id is null then 'The container is not on a booking' end,
                                    case when v_depot is not null and not exists (select 1 from public.empty_depots d where d.tenant_id = v_t and lower(btrim(d.name)) = lower(v_depot)) then 'The depot ' || left(v_depot, 80) || ' is not in our list' end), '');
  perform set_config('app.kl_agent_move', '1', true);
  v_id := public.kl_portal_request('gate_event', r.booking_id, jsonb_build_object('send_id', p_id, 'agent', (select g.name from public.agents g where g.id = v_agent), 'container_id', r.container_id, 'container_no', v_no, 'event', p_event, 'event_at', p_event_at, 'depot_name', v_depot, 'condition', p_condition,
      'eir_name', v_eir ->> 'name', 'eir', v_eir, 'photos', v_photos, 'port', v_port, 'note', nullif(btrim(p_note), ''), 'not_matched', v_clash), r.container_id::text);
  perform set_config('app.kl_agent_move', '', true);
  perform public._portal_note_agent(v_t, v_agent, auth.uid(), 'Reported a gate move', v_no || ' ' || public._kl_agent_move_name(p_event));
  return v_id;
end $$;
create or replace function public.kl_agent_report_gate_move(p_container_no text, p_event text, p_event_at timestamptz, p_depot_name text default null, p_condition text default null, p_eir_name text default null, p_note text default null) returns uuid language plpgsql security definer set search_path to 'public' as $$
begin raise exception 'Send the move with its EIR file, on the page Gate moves.' using errcode = 'restrict_violation'; end $$;

-- the general request call takes no gate move by itself: it would go without its EIR, and for any container
select pg_temp.swap(3841, 'public.kl_portal_request(text,uuid,jsonb,text)', $a$  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then$a$, $b$  if p_type in ('gate_event', 'survey') and coalesce(current_setting('app.kl_agent_move', true), '') <> '1' then raise exception 'Send the move with its EIR file, on the page Gate moves.' using errcode = 'restrict_violation'; end if; /* 3841 */
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then$b$);

-- the moves the whole office reported
create or replace function public.kl_agent_moves() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_agent uuid;
begin
  perform public.kl_portal_check('agent'); v_agent := public._kl_agent_now();
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'no', a.payload ->> 'container_no', 'event', a.payload ->> 'event', 'event_at', a.payload ->> 'event_at', 'depot', a.payload ->> 'depot_name', 'condition', a.payload ->> 'condition',
      'eir_name', a.payload ->> 'eir_name', 'photos', case when jsonb_typeof(a.payload -> 'photos') = 'array' then jsonb_array_length(a.payload -> 'photos') else 0 end,
      'status', case a.status when 'Pending' then 'Waiting' when 'Approved' then 'Accepted' else 'Not accepted' end, 'reason', a.reject_reason, 'sent_by', a.requested_by, 'sent_at', a.requested_at) order by a.requested_at desc)
    from (select * from public.approvals x where x.tenant_id = public.auth_tenant_id() and x.entity_type = 'portal_gate_event' and x.payload ->> 'agent_id' = v_agent::text order by x.requested_at desc limit 500) a), '[]'::jsonb);
end $$;

-- ---------- accepting: the depot's gate EIR is made with the files. That table is for a depot gate, so a move at the port gate keeps its files on the request
select pg_temp.swap(3841, 'public.kl_decide_portal_request(uuid,boolean,text)', $a$    if a.payload->>'event' = 'gate_in_depot' and a.payload->>'condition' in$a$, $b$    if a.payload->>'event' in ('gate_in_depot', 'gate_out_depot') and jsonb_typeof(a.payload->'eir') = 'object' then /* 3841 */
      insert into public.kl_gate_eirs (tenant_id, container_id, direction, gate_at, depot_id, booking_id, condition, remark, eir_file, photos, created_by_name)
      values (a.tenant_id, (a.payload->>'container_id')::uuid, case a.payload->>'event' when 'gate_in_depot' then 'in' else 'out' end, (a.payload->>'event_at')::timestamptz, v_depot, a.booking_id, coalesce(a.payload->>'condition', 'sound'),
              nullif(a.payload->>'note', ''), a.payload->'eir', coalesce(a.payload->'photos', '[]'::jsonb), left(coalesce((select g.name from public.agents g where g.id = public.try_uuid(a.payload->>'agent_id')), 'Agent') || ', accepted by ' || v_name, 200));
    end if;
    if a.payload->>'event' = 'gate_in_depot' and a.payload->>'condition' in$b$);
-- staff correct such an EIR later (seal, depot): the agent's files on it stay
create or replace function public._kl_eir_new_files(p_eir uuid, p_files jsonb) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(f), '[]'::jsonb) from jsonb_array_elements(p_files) f where not exists (select 1 from public.kl_gate_eirs e where e.id = p_eir and e.tenant_id = public.auth_tenant_id() and jsonb_build_array(e.eir_file) || e.photos @> jsonb_build_array(jsonb_build_object('path', f -> 'path'))) $$;
select pg_temp.swap(3841, 'public.kl_gate_eir_save(uuid,uuid,text,timestamp with time zone,uuid,uuid,text,text,text,text,jsonb,jsonb)', 'kl_gate_eir_files_ok(v_photos, v_prefix)', 'kl_gate_eir_files_ok(public._kl_eir_new_files(p_id, v_photos), v_prefix)');
select pg_temp.swap(3841, 'public.kl_gate_eir_save(uuid,uuid,text,timestamp with time zone,uuid,uuid,text,text,text,text,jsonb,jsonb)', 'kl_gate_eir_files_ok(jsonb_build_array(p_eir_file), v_prefix)', 'kl_gate_eir_files_ok(public._kl_eir_new_files(p_id, jsonb_build_array(p_eir_file)), v_prefix)');
-- the notice of the answer names the container
select pg_temp.swap(3841, 'public.tg_portal_request_decided()', $a$  v_page := case v_type$a$, $b$  if new.entity_type = 'portal_gate_event' and new.payload ? 'send_id' then v_what := 'Gate move of ' || (new.payload->>'container_no'); end if; /* 3841 */
  v_page := case v_type$b$);

-- the door for the edge function portal-download (kind 'agent_doc'): asks _kl_agent_doc_file of 3844, which knows whose paper it is
create or replace function public.kl_agent_doc_file(p_id uuid) returns table(tenant_id uuid, storage_path text, file_name text) language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public._kl_agent_now() is null or to_regprocedure('public._kl_agent_doc_file(uuid)') is null then return; end if;
  return query select d.tenant_id, d.storage_path, d.file_name from public._kl_agent_doc_file(p_id) d where d.tenant_id = public.auth_tenant_id();
end $$;

do $g$ declare s text; begin
  foreach s in array array['kl_agent_boxes()', 'kl_agent_moves()', 'kl_agent_doc_file(uuid)', 'kl_agent_move_send(uuid,text,text,timestamptz,text,text,jsonb,text)', 'kl_agent_eir_folder_mine(text)'] loop
    execute format('revoke all on function public.%s from public, anon', s); execute format('grant execute on function public.%s to authenticated', s);
  end loop;
  foreach s in array array['_kl_agent_box_rows()', '_kl_agent_box_note(uuid)', '_kl_agent_file(jsonb,text,boolean)', '_kl_eir_new_files(uuid,jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', s);
  end loop;
end $g$;
insert into public._functions_before (migration, signature, body) values (3841, '(done)', 'select 1');
notify pgrst, 'reload schema';
