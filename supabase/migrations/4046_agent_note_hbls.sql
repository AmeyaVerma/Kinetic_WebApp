-- 4046 (Siddharth, 29 Dec 2026): a debit note to an agent names the House BLs it is for, chosen from a search, with the containers of each BL.
-- "debit note for agent will have these details always": every note lists, per shipment, our booking no., the line booking no., the HBL no. and the containers.
-- A booking with no HBL yet can be chosen too and prints as pending.
-- Only the BLs of that agent's own bookings can be chosen (freight: the agent on the booking; Kinetic NVOCC: the agent at the POL or POD, as on the SOA).
-- What is printed is kept on the note, so a later change on the booking never changes a note already made. After 4043. Undo: 4046_undo.sql
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4046) then raise exception '4046 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4043) then raise exception 'Run 4043 first. Nothing was changed.'; end if;
end $g$;

alter table public.agent_debit_notes add column bls jsonb;

create function public._agent_note_bls(p_tenant uuid, p_kind text, p_agent uuid)
returns table(id uuid, booking_id uuid, ref text, line_no text, hbl text, pol text, pod text, day date, boxes jsonb, n integer, mix text, not_split boolean) language sql stable security definer set search_path to 'public' as $f$
  with b as (
    select s.id, s.id as booking_id, s.ref, coalesce(trim(s.line_booking_no), '') as line_no, nullif(trim(s.hbl_no), '') as hbl, coalesce(nullif(trim(s.port_of_loading), ''), nullif(trim(s.origin), '')) as pol, nullif(trim(s.destination), '') as pod, k.day,
           (select jsonb_agg(jsonb_build_object('no', nullif(trim(c.container_no), ''), 'size', nullif(trim(c.size_type), '')) order by c.container_no) from public.ff_containers c where c.ff_shipment_id = s.id) as boxes,
           public.ops_lead_int(s.number_of_containers::text) as booked, nullif(trim(coalesce(s.container_type, s.size_of_container)), '') as size, false as not_split
      from public._rks_soa_bookings(p_tenant) k join public.ff_shipments s on s.id = k.booking_id
     where p_kind = 'freight' and k.agent_id = p_agent and (k.left_out is null or k.left_out like 'Already%')
    union all
    select coalesce(l.id, v.id), v.id, v.booking_ref, null, trim(l.bl_number), nullif(trim(v.pol), ''), nullif(trim(v.pod), ''), coalesce(v.booking_date, (v.created_at at time zone 'Asia/Kolkata')::date),
           case when own.j is not null then own.j when h.n < 2 then allb.j end, case when own.j is null and h.n < 2 then v.container_qty end, nullif(trim(coalesce(nullif(trim(v.container_type), ''), v.size_of_container)), ''),
           own.j is null and h.n > 1
      from public.bookings v left join public.bls l on l.booking_id = v.id and lower(l.role) = 'house' and l.cancelled_at is null and nullif(trim(l.bl_number), '') is not null
      cross join lateral (select count(*) as n from public.bls x where x.booking_id = v.id and lower(x.role) = 'house' and x.cancelled_at is null) h
      cross join lateral (select jsonb_agg(jsonb_build_object('no', trim(c.container_no), 'size', (select coalesce(nullif(trim(bc.size_group), ''), nullif(trim(v.container_type), '')) from public.booking_containers bc join public.containers q on q.id = bc.container_id
                                   where bc.booking_id = v.id and q.container_no = c.container_no limit 1)) order by c.container_no) as j from public.bl_containers c where c.bl_id = l.id) own
      cross join lateral (select jsonb_agg(jsonb_build_object('no', trim(q.container_no), 'size', coalesce(nullif(trim(bc.size_group), ''), nullif(trim(v.container_type), ''))) order by q.container_no) as j
                            from public.booking_containers bc join public.containers q on q.id = bc.container_id
                           where bc.booking_id = v.id and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking')) allb
     where p_kind = 'nvocc' and v.tenant_id = p_tenant and v.id in (select k.id from public._kl_soa_bookings(p_tenant, p_agent) k))
  select b.id, b.booking_id, b.ref, b.line_no, b.hbl, b.pol, b.pod, b.day, coalesce(b.boxes, '[]'::jsonb), coalesce(jsonb_array_length(b.boxes), b.booked, 0),
         coalesce((select string_agg(q.n || ' x ' || q.z, ' + ' order by q.z) from (select coalesce(e ->> 'size', b.size, 'container') as z, count(*) as n from jsonb_array_elements(b.boxes) e group by 1) q),
                  case when b.booked > 0 then b.booked || ' x ' || coalesce(b.size, 'container') end), b.not_split
    from b
$f$;
revoke all on function public._agent_note_bls(uuid, text, uuid) from public, anon, authenticated;

-- the list to choose from: Admins only, as the note itself
create function public.agent_debit_note_bls(p_kind text, p_agent uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := case when p_kind = 'nvocc' then public.kl_agency_admin() else public._rks_soa_admin() end;
begin
  if p_kind not in ('freight', 'nvocc') then raise exception 'Choose freight or NVOCC.' using errcode = 'check_violation'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.day desc nulls last, x.ref desc, x.hbl) from public._agent_note_bls(v_t, p_kind, p_agent) x), '[]'::jsonb);
end $f$;
revoke all on function public.agent_debit_note_bls(text, uuid) from public, anon;
grant execute on function public.agent_debit_note_bls(text, uuid) to authenticated;

do $x$ declare r record; d text; s text := 'public.agent_debit_note_make(jsonb)'; begin
  d := pg_get_functiondef(s::regprocedure);
  insert into public._functions_before (migration, signature, body) values (4046, s, d);
  for r in select * from (values
    (1, $a$v_iss jsonb := public._agent_papers_issuer();$a$, $b$v_iss jsonb := public._agent_papers_issuer(); v_bls jsonb; v_want int; v_bks uuid[];$b$),
    (2, $a$  if v_bk is not null then$a$, $b$  -- the House BLs it is for: this agent's own only, with their containers as they are now
  if jsonb_typeof(p -> 'bls') is distinct from 'array' or jsonb_array_length(p -> 'bls') = 0 then
    if exists (select 1 from public._agent_note_bls(v_t, v_kind, v_agent)) then raise exception 'Choose the shipments the debit note is for.' using errcode = 'check_violation'; end if;
  else
    select count(distinct x) into v_want from jsonb_array_elements_text(p -> 'bls') x;
    if v_want > 60 then raise exception 'A debit note takes up to 60 shipments.' using errcode = 'check_violation'; end if;
    select jsonb_agg(jsonb_build_object('id', k.id, 'booking_id', k.booking_id, 'ref', k.ref, 'line_no', k.line_no, 'hbl', k.hbl, 'pol', k.pol, 'pod', k.pod, 'boxes', k.boxes, 'n', k.n, 'mix', k.mix) order by k.day, k.ref, k.hbl), array_agg(distinct k.booking_id)
      into v_bls, v_bks from public._agent_note_bls(v_t, v_kind, v_agent) k where k.id::text in (select x from jsonb_array_elements_text(p -> 'bls') x);
    if coalesce(jsonb_array_length(v_bls), 0) <> v_want then raise exception 'One of the shipments is not a booking of this agent. Choose them again.' using errcode = 'check_violation'; end if;
    v_bk := case when cardinality(v_bks) = 1 then v_bks[1] end;
  end if;
  if v_bk is not null then$b$),
    (3, $a$  if jsonb_typeof(p -> 'lines') is distinct from 'array'$a$, $b$  if v_bls is not null then v_bl := case when jsonb_array_length(v_bls) = 1 then v_bls -> 0 ->> 'hbl' end; end if;
  if jsonb_typeof(p -> 'lines') is distinct from 'array'$b$),
    (4, $a$'ref', v_ref, 'bl', v_bl,$a$, $b$'ref', coalesce((select k ->> 'ref' from jsonb_array_elements(v_bls) k where k ->> 'id' = l.j ->> 'bl'), v_ref), 'bl', coalesce((select k ->> 'hbl' from jsonb_array_elements(v_bls) k where k ->> 'id' = l.j ->> 'bl'), v_bl),$b$),
    (5, $a$  v_cur := v_c ->> 'currency';$a$, $b$  if v_bls is not null then 
    select v_what || ' (' || case when length(q.x) > 2500 then left(q.x, 2500) || '... all on the debit note' else q.x end || ')' into v_what
      from (select string_agg(concat_ws(', ', k ->> 'ref', case when k ->> 'line_no' is not null then 'line booking ' || coalesce(nullif(k ->> 'line_no', ''), 'pending') end, 'HBL ' || coalesce(k ->> 'hbl', 'pending'),
                     coalesce(k ->> 'mix' || coalesce(': ' || (select string_agg(e ->> 'no', ' ') from jsonb_array_elements(k -> 'boxes') e), ''), 'containers pending')), '; ') as x from jsonb_array_elements(v_bls) k) q;
  end if;
  v_cur := v_c ->> 'currency';$b$),
    (6, $a$amount_in_words, lines, issuer, created_by_name)$a$, $b$amount_in_words, lines, issuer, created_by_name, bls)$b$),
    (7, $a$(select q.name from public.profiles q where q.id = auth.uid()));
  perform set_config$a$, $b$(select q.name from public.profiles q where q.id = auth.uid()), v_bls);
  perform set_config$b$)) v(n, a, b) order by n
  loop
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '4046: % has changed (part %).', s, r.n; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $x$;
insert into public._functions_before (migration, signature, body) values (4046, '(done)', 'select 1');
notify pgrst, 'reload schema';
