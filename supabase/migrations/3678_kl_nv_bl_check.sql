-- A second run stops here and changes nothing; 3678_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3678 and signature = '(done)') then raise exception '3678 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3678 BL checker for Kinetic NVOCC (D14, S30): the line's MBL against our own House BLs together: vessel, voyage, ports, containers, seals, weight and packages, and the right parties.
-- What our House BLs say comes from the BL itself: the copy kept when it was issued, or for a draft what is typed on it, or else the booking. On an import the MBL's consignee is Kinetic at the
-- ports where we are the agent (Nhava Sheva and Mundra), elsewhere Kinetic or the agent there; on an export the shipper is Kinetic and the consignee is the agent or Kinetic.
-- It says what differs. It stops nothing, and no customer sees it. Switch: bl_check.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

create table if not exists public.nv_bl_checks (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id), booking_id uuid not null references public.bookings(id) on delete cascade,
  document_id uuid not null references public.booking_documents(id) on delete cascade, method text not null check (method in ('text', 'ocr')), read jsonb not null, results jsonb not null,
  mismatches int not null, unreadable int not null, status text not null check (status in ('ok', 'mismatch', 'unreadable')), created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now());
create index if not exists nv_bl_checks_booking on public.nv_bl_checks (booking_id, created_at desc);
create index if not exists nv_bl_checks_document on public.nv_bl_checks (document_id);
create index if not exists nv_bl_checks_tenant on public.nv_bl_checks (tenant_id);
alter table public.nv_bl_checks enable row level security;
drop policy if exists "staff read nvocc bl checks" on public.nv_bl_checks;
create policy "staff read nvocc bl checks" on public.nv_bl_checks for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()) and (select public.can_read_nvocc()));
revoke all on public.nv_bl_checks from anon, authenticated; grant select on public.nv_bl_checks to authenticated;

create or replace function public._bl_num(p text) returns numeric language sql immutable set search_path to 'public' as $$ select nullif(substring(replace(coalesce(p, ''), ',', '') from '\d+(?:\.\d+)?'), '')::numeric $$;

-- One row for each live House BL of a booking: what it says. `own` = its own containers (issued, or typed on it), not the booking's.
create or replace function public._nv_house_facts(p_booking uuid) returns table(bl_number text, vessel text, voyage text, pol text, pod text, boxes jsonb, gross numeric, own boolean) language sql stable security definer set search_path to 'public' as $$
  with bk as (select b.*, coalesce((select jsonb_agg(jsonb_build_object('no', d ->> 'containerNo', 'seal', coalesce(nullif(btrim(d ->> 'customSealNo'), ''), d ->> 'sealNo'), 'seal2', d ->> 'sealNo', 'gross', d ->> 'grossWeight', 'pkgs', d ->> 'noOfPkgs'))
         from jsonb_array_elements(case when jsonb_typeof(b.container_details) = 'array' then b.container_details else '[]'::jsonb end) d where nullif(btrim(d ->> 'containerNo'), '') is not null), '[]'::jsonb) bx
       from public.bookings b where b.id = p_booking),
  h as (select l.bl_number, l.status, l.current_fields -> 'bl_edits' e, (select v.snapshot from public.document_versions v where v.booking_id = p_booking and v.doc_type = 'bl' and v.equipment_group = l.bl_number order by v.version desc limit 1) snap
          from public.bls l where l.booking_id = p_booking and l.role = 'House' and l.status <> 'Cancelled')
  select h.bl_number,
    coalesce(case when f.kept then h.snap ->> 'oceanVessel' end, nullif(btrim(split_part(h.e ->> 'vesselVoyage', '/', 1)), ''), bk.vessel_name),
    coalesce(case when f.kept then h.snap ->> 'voyageNo' end, nullif(btrim(split_part(h.e ->> 'vesselVoyage', '/', 2)), ''), bk.voyage_no),
    coalesce(case when f.kept then h.snap ->> 'portOfLoading' end, nullif(h.e ->> 'portOfLoading', ''), bk.pol), coalesce(case when f.kept then h.snap ->> 'portOfDischarge' end, nullif(h.e ->> 'portOfDischarge', ''), bk.pod),
    case when f.kept and jsonb_typeof(h.snap -> 'kl' -> 'boxes') = 'array' then h.snap -> 'kl' -> 'boxes' when jsonb_typeof(h.e -> 'boxes') = 'array' then h.e -> 'boxes' else bk.bx end,
    public._bl_num(case when f.kept then h.snap ->> 'grossWeightKgs' else coalesce(nullif(h.e ->> 'grossWeight', ''), bk.gross_weight_kg::text) end),
    f.kept or jsonb_typeof(h.e -> 'boxes') = 'array'
  from h cross join bk cross join lateral (select h.status in ('Issued', 'Released') and h.snap is not null as kept) f $$;

create or replace function public.save_nv_bl_check(p_doc uuid, p_read jsonb, p_method text default 'text') returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d public.booking_documents%rowtype; b public.bookings%rowtype; res jsonb := '[]'; r record; v_id uuid; v_us text; v_agent text; v_origin text; v_ours boolean; v_box jsonb; m text[]; h text[]; v_miss text[]; v_extra text[]; v_bad text;
  v_w numeric; v_hw numeric; v_p numeric; v_hp numeric; v_n int; v_own int; v_seals int; v_diff int; v_un int; v_st text;
begin
  select * into d from public.booking_documents where id = p_doc and tenant_id = public.auth_tenant_id() and removed_at is null;
  if not found or not public._kl_feature(d.tenant_id, 'bl_check') then raise exception 'That MBL file does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.is_staff() and public.can_write_documents()) then raise exception 'You do not have access to check a BL. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  if d.doc_type <> 'Master BL' then raise exception 'Only the line''s Master BL is checked here.' using errcode = 'restrict_violation'; end if;
  if jsonb_typeof(p_read) is distinct from 'object' or length(p_read::text) > 400000 then raise exception 'That read is not a BL.' using errcode = 'check_violation'; end if;
  select * into b from public.bookings where id = d.booking_id and module = 'nvocc'; if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select count(*), count(*) filter (where own) into v_n, v_own from public._nv_house_facts(b.id);
  if v_n = 0 then raise exception 'There is no House BL to check it against yet.' using errcode = 'restrict_violation'; end if;
  select upper(split_part(btrim(legal_name), ' ', 1)) into v_us from public.company_settings where tenant_id = b.tenant_id limit 1;

  -- number, ship and route: every House BL has to say the same as the MBL
  for r in with f as (select * from public._nv_house_facts(b.id))
      select 'bl_no' field, 'MBL number' label, true exact, p_read ->> 'bl_no' bl, nullif(array[b.mbl_no], array[null]) ours
      union all select 'vessel', 'Vessel', false, p_read ->> 'vessel', (select array_agg(distinct vessel) filter (where public._bl_norm(vessel) is not null) from f)
      union all select 'voyage', 'Voyage', true, p_read ->> 'voyage', (select array_agg(distinct voyage) filter (where public._bl_tight(voyage) is not null) from f)
      union all select 'pol', 'Port of loading', false, p_read ->> 'pol', (select array_agg(distinct pol) filter (where public._bl_norm(pol) is not null) from f)
      union all select 'pod', 'Port of discharge', false, p_read ->> 'pod', (select array_agg(distinct pod) filter (where public._bl_norm(pod) is not null) from f) loop
    res := res || jsonb_build_object('field', r.field, 'label', r.label, 'bl', r.bl, 'booking', array_to_string(r.ours, ', '), 'status', case when public._bl_tight(r.bl) is null then 'unreadable' when public._bl_tight(array_to_string(r.ours, '')) is null then 'not on booking'
      when (select bool_and(case when r.exact then public._bl_tight(x) = public._bl_tight(r.bl) else public._bl_near(r.bl, x) end) from unnest(r.ours) x) then 'match' else 'differs' end);
  end loop;

  -- the parties of an MBL are us and the agent on the other side
  v_ours := public._kl_we_are_agent_on(b.tenant_id, b.pod, coalesce(b.booking_date::date, (now() at time zone 'Asia/Kolkata')::date));
  select name into v_agent from public.agents where id::text = coalesce(b.pod_agent_id::text, b.destination_agent_id::text); select name into v_origin from public.agents where id::text = b.origin_agent_id::text;
  for r in select 'consignee' field, 'Consignee' label, p_read ->> 'consignee' bl, case when b.direction <> 'Import' or not v_ours then v_agent end agent, b.direction = 'Import' and v_ours only_us
      union all select 'shipper', 'Shipper', p_read ->> 'shipper', case when b.direction = 'Import' then v_origin end, b.direction = 'Export' loop
    res := res || jsonb_build_object('field', r.field, 'label', r.label, 'bl', r.bl, 'booking', case when r.only_us then initcap(v_us) || ', our own company' else concat_ws(' or ', r.agent, initcap(v_us)) end,
      'status', case when public._bl_norm(r.bl) is null then 'unreadable' when public._bl_tight(r.bl) like '%' || public._bl_tight(v_us) || '%' or not r.only_us and public._bl_near(r.bl, r.agent) then 'match'
        when not r.only_us and r.agent is null then 'not on booking' else 'differs' end);
  end loop;

  -- containers of all House BLs together
  select jsonb_agg(x) into v_box from public._nv_house_facts(b.id) f cross join lateral jsonb_array_elements(f.boxes) x;
  select array_agg(distinct public._bl_tight(x ->> 'no')) filter (where public._bl_tight(x ->> 'no') is not null) into m from jsonb_array_elements(case when jsonb_typeof(p_read -> 'containers') = 'array' then p_read -> 'containers' else '[]' end) x;
  select array_agg(distinct public._bl_tight(x ->> 'no')) filter (where public._bl_tight(x ->> 'no') is not null) into h from jsonb_array_elements(coalesce(v_box, '[]')) x;
  select array_agg(x) into v_miss from unnest(h) x where x <> all (coalesce(m, '{}')); select array_agg(x) into v_extra from unnest(m) x where x <> all (coalesce(h, '{}'));
  res := res || jsonb_build_object('field', 'containers', 'label', 'Containers', 'bl', cardinality(m)::text, 'booking', cardinality(h)::text, 'status', case when m is null then 'unreadable' when h is null then 'not on booking' when v_miss is null and v_extra is null then 'match' else 'differs' end,
    'detail', concat_ws('; ', 'not on the MBL: ' || array_to_string(v_miss, ', '), 'not on our House BLs: ' || array_to_string(v_extra, ', ')));
  select string_agg(q.no || ' (MBL ' || q.ms || ', House BL ' || q.hs || ')', '; ' order by q.no), count(*) into v_bad, v_seals from (
    select public._bl_tight(x ->> 'no') no, x ->> 'seal' ms, (select string_agg(distinct y ->> 'seal', ', ') from jsonb_array_elements(coalesce(v_box, '[]')) y where public._bl_tight(y ->> 'no') = public._bl_tight(x ->> 'no') and public._bl_tight(y ->> 'seal') is not null) hs,
           exists (select 1 from jsonb_array_elements(coalesce(v_box, '[]')) y where public._bl_tight(y ->> 'no') = public._bl_tight(x ->> 'no') and public._bl_tight(x ->> 'seal') in (public._bl_tight(y ->> 'seal'), public._bl_tight(y ->> 'seal2'))) good
      from jsonb_array_elements(case when jsonb_typeof(p_read -> 'containers') = 'array' then p_read -> 'containers' else '[]' end) x where public._bl_tight(x ->> 'seal') is not null) q where q.hs is not null and not q.good;
  res := res || jsonb_build_object('field', 'seals', 'label', 'Seal numbers', 'bl', null, 'booking', null, 'detail', v_bad, 'status', case when m is null or not exists (select 1 from jsonb_array_elements(p_read -> 'containers') x where public._bl_tight(x ->> 'seal') is not null) then 'unreadable'
    when not exists (select 1 from jsonb_array_elements(coalesce(v_box, '[]')) y where public._bl_tight(y ->> 'seal') is not null) then 'not on booking' when v_bad is null then 'match' else 'differs' end);

  -- totals: the House BLs together. A single one, or all of them on the booking's own containers, says the booking's total once.
  if v_n = 1 or v_own = v_n then select sum(gross) into v_hw from public._nv_house_facts(b.id); select sum(public._bl_num(x ->> 'pkgs')) into v_hp from jsonb_array_elements(coalesce(v_box, '[]')) x;
  elsif v_own = 0 then v_hw := public._bl_num(b.gross_weight_kg::text); select sum(public._bl_num(x ->> 'pkgs')) into v_hp from (select boxes from public._nv_house_facts(b.id) limit 1) f cross join lateral jsonb_array_elements(f.boxes) x; end if;
  v_w := public._bl_num(p_read ->> 'gross_weight_kg'); v_p := public._bl_num(p_read ->> 'packages');
  res := res || jsonb_build_object('field', 'gross_weight', 'label', 'Gross weight (kg)', 'bl', v_w, 'booking', v_hw, 'status', case when v_w is null then 'unreadable' when v_hw is null then 'not on booking' when abs(v_w - v_hw) <= greatest(1, v_hw * 0.005) then 'match' else 'differs' end)
             || jsonb_build_object('field', 'packages', 'label', 'Packages', 'bl', v_p, 'booking', v_hp, 'status', case when v_p is null then 'unreadable' when v_hp is null then 'not on booking' when v_p = v_hp then 'match' else 'differs' end);

  select count(*) filter (where x ->> 'status' = 'differs'), count(*) filter (where x ->> 'status' = 'unreadable') into v_diff, v_un from jsonb_array_elements(res) x;
  v_st := case when v_diff > 0 then 'mismatch' when v_un > 0 then 'unreadable' else 'ok' end;
  insert into public.nv_bl_checks (tenant_id, booking_id, document_id, method, read, results, mismatches, unreadable, status, created_by_name)
  values (b.tenant_id, b.id, d.id, case when p_method = 'ocr' then 'ocr' else 'text' end, p_read - '_layout', res, v_diff, v_un, v_st, coalesce((select name from public.profiles where id = auth.uid()), 'Staff')) returning id into v_id;
  return jsonb_build_object('id', v_id, 'status', v_st, 'mismatches', v_diff, 'unreadable', v_un, 'results', res);
end $$;
revoke all on function public._nv_house_facts(uuid), public._bl_num(text) from public, anon, authenticated;
revoke all on function public.save_nv_bl_check(uuid, jsonb, text) from public, anon; grant execute on function public.save_nv_bl_check(uuid, jsonb, text) to authenticated;

insert into public._functions_before (migration, signature, body) values (3678, '(done)', 'select 1');
notify pgrst, 'reload schema';
