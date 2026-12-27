-- A second run stops here and changes nothing; 4003_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4003 and signature = '(done)') then raise exception '4003 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 4003 (27 Dec 2026): the search finds a booking by any words in any order, and says where it stands (Siddharth: "capt sir will use this as he gets calls suddenly").
-- Before, one plain word ("booking") or a word matched to one field only could end in "Nothing matches".
-- _find_bookings: every word may stand in any field (customer, shipper, consignee, notify, ports, vessel, voyage, agent, line, cargo, container, BL and booking numbers) or be a
--   month of the ETD or ETA. Words like "booking" are left out. A word found nowhere is tried as a typing slip of a known name. No booking with all the words: the nearest ones.
--   It runs with the rights of the person: row security gives only the open company's bookings.
-- search_bookings: the open company's answer, with the stage of each booking. No amount is in it.
-- Each company's search answers with its own bookings only (Siddharth: RKS shows RKS). Nothing is written.
create or replace function public._slip(a text, b text) returns int language plpgsql immutable set search_path = public as $$
declare d int[] := array(select generate_series(0, length(b))); e int[]; f int[]; i int; j int; c int;
begin -- how many typing slips (a letter wrong, missing, extra, or two swapped) between two words
  for i in 1..length(a) loop
    e := array[i];
    for j in 1..length(b) loop
      c := case when substr(a, i, 1) = substr(b, j, 1) then 0 else 1 end;
      e[j + 1] := least(e[j] + 1, d[j + 1] + 1, d[j] + c);
      if i > 1 and j > 1 and substr(a, i, 1) = substr(b, j - 1, 1) and substr(a, i - 1, 1) = substr(b, j, 1) then e[j + 1] := least(e[j + 1], f[j - 1] + 1); end if;
    end loop;
    f := d; d := e;
  end loop;
  return d[length(b) + 1];
end $$;

/* every searchable field of every booking of one company, freight and NVOCC; "num" is a number typed with or without spaces and dashes */
create or replace function public._booking_fields(p_tenant uuid) returns table (kind text, id uuid, o int, label text, value text, num boolean) language sql stable set search_path = public as $$
  select 'ff', s.id, m.* from public.ff_shipments s cross join lateral (values
      (1, 'Booking', s.ref, true), (2, 'Customer', s.customer_name, false), (3, 'POL', concat_ws(' ', s.port_of_loading, nullif(s.origin, s.port_of_loading)), false), (4, 'POD', concat_ws(' ', s.destination, s.fpod), false),
      (5, 'MBL', s.mbl_no, true), (6, 'HBL', s.hbl_no, true), (7, 'Line booking no.', s.line_booking_no, true), (8, 'Agent booking no.', s.agent_booking_no, true), (9, 'Customer reference', s.customer_reference, true),
      (10, 'Shipper', s.shipper, false), (11, 'Consignee', s.consignee, false), (12, 'Notify party', s.notify_party, false), (13, 'Vessel', concat_ws(' ', s.vessel_name, s.voyage_no), false),
      (14, 'Line', s.line_name, false), (15, 'Agent', s.agent_name, false), (16, 'Cargo', s.commodity, false)) m(o, label, value, num)
    where s.tenant_id = p_tenant and s.deleted_at is null and not coalesce(s.is_test, false) and nullif(btrim(m.value), '') is not null
  union all
  select 'ff', c.ff_shipment_id, 17, 'Container', c.container_no, true from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id
    where c.tenant_id = p_tenant and s.deleted_at is null and not coalesce(s.is_test, false) and nullif(c.container_no, '') is not null
  union all
  select 'nv', b.id, m.* from public.bookings b cross join lateral (values
      (1, 'Booking', b.booking_ref, true), (2, 'Customer', b.booking_party_name, false), (3, 'POL', concat_ws(' ', b.pol, nullif(b.port_of_receipt, b.pol)), false), (4, 'POD', concat_ws(' ', b.pod, nullif(b.final_place_of_discharge, b.pod)), false),
      (5, 'MBL', b.mbl_no, true), (6, 'HBL', b.hbl_no, true), (9, 'Customer reference', b.customer_reference, true),
      (10, 'Shipper', b.shipper, false), (11, 'Consignee', b.consignee, false), (12, 'Notify party', b.notify_party, false), (13, 'Vessel', concat_ws(' ', b.vessel_name, b.voyage_no), false),
      (14, 'Line', b.shipping_line, false), (16, 'Cargo', b.commodity, false)) m(o, label, value, num)
    where b.tenant_id = p_tenant and b.module = 'nvocc' and not coalesce(b.is_test, false) and nullif(btrim(m.value), '') is not null
  union all
  select 'nv', x.booking_id, 17, 'Container', c.container_no, true from public.booking_containers x join public.containers c on c.id = x.container_id join public.bookings b on b.id = x.booking_id
    where b.tenant_id = p_tenant and b.module = 'nvocc' and not coalesce(b.is_test, false) and coalesce(x.release_reason, '') not in ('swapped', 'unallocated') and c.container_no is not null
  union all
  select 'nv', l.booking_id, m.* from public.bls l join public.bookings b on b.id = l.booking_id cross join lateral (values (6, 'BL', l.bl_number, true), (5, 'MBL', l.mbl_number, true), (7, 'Line booking no.', l.carrier_booking_no, true)) m(o, label, value, num)
    where l.tenant_id = p_tenant and l.status is distinct from 'Cancelled' and b.module = 'nvocc' and not coalesce(b.is_test, false) and nullif(btrim(m.value), '') is not null
$$;

/* does one field hold one word: anywhere in it; a word of up to 3 letters only where a word starts ("mar" is not in "samara") */
create or replace function public._field_has(p_value text, p_num boolean, w text) returns boolean language sql immutable set search_path = public as $$
  select case when p_num then position(regexp_replace(w, '[^a-z0-9]', '', 'g') in regexp_replace(lower(p_value), '[^a-z0-9]', '', 'g')) > 0 and w ~ '[a-z0-9]'
              when w ~ '^[a-z]{1,3}$' then lower(p_value) ~ ('\m' || w) else position(w in lower(p_value)) > 0 end
$$;

create or replace function public._find_bookings(p_tenant uuid, p_q text, p_skip text[] default '{}', p_limit int default 5) returns jsonb language plpgsql stable set search_path = public as $$
declare
  months text[] := array['january','february','march','april','may','june','july','august','september','october','november','december'];
  plain text[] := array['booking','bookings','shipment','shipments','job','jobs','file','container','containers','cntr','box','boxes','status','update','details','detail','info','about','show','find','search','where','what','when','is','are','the','of','for','from','to','and','in','on','at','with','my','our','any','all','no','number','ref','customer','vessel','port','line','please','ltd','pvt'];
  none jsonb := '{"words": [], "total": 0, "near": false, "rows": []}'; v_words text[]; v_use text[] := '{}'; v_dir text; v_said jsonb := '[]'; w text; u text; v_out jsonb;
begin
  if p_tenant is null then return none; end if;
  v_words := array(select x.w from (select t.w, min(t.o) o from (select btrim(lower(y), '.,;:()"''?!') w, o from regexp_split_to_table(left(coalesce(p_q, ''), 200), '\s+') with ordinality z(y, o)) t
                    where length(t.w) >= 2 and not t.w = any (plain) and not t.w = any (coalesce(p_skip, '{}')) group by t.w) x order by x.o limit 6);
  select initcap(x) into v_dir from unnest(v_words) x where x in ('import', 'export') limit 1;
  v_words := array(select x from unnest(v_words) with ordinality z(x, o) where x not in ('import', 'export', 'nvocc', 'freight') order by o);
  if cardinality(v_words) = 0 then return none; end if;
  -- a word that stands nowhere: perhaps a slip in typing a known name
  foreach w in array v_words loop
    u := w;
    if w ~ '^[a-z]{4,}$' and not exists (select 1 from unnest(months) m where m like w || '%') and not exists (select 1 from public._booking_fields(p_tenant) f where public._field_has(f.value, f.num, w)) then
      select k.k into u from (select distinct k from public._booking_fields(p_tenant) f cross join lateral regexp_split_to_table(lower(f.value), '[^a-z]+') k
                               where not f.num and length(k) between length(w) - 2 and length(w) + 2 and length(k) >= 4 and left(k, 1) = left(w, 1)) k
       where public._slip(w, k.k) <= case when length(w) >= 7 then 2 else 1 end order by public._slip(w, k.k), k.k limit 1;
      u := coalesce(u, w);
    end if;
    v_use := v_use || u;
  end loop;

  with f as materialized (select * from public._booking_fields(p_tenant)),
  words as (select x.w, x.typed, x.n, (select i from generate_subscripts(months, 1) i where length(x.w) >= 3 and months[i] like x.w || '%' limit 1) mon
              from unnest(v_use, v_words) with ordinality x(w, typed, n)),
  b as (
    select 'ff' kind, s.id, s.ref, coalesce(s.booking_type, 'Import') type, s.customer_name customer, s.shipper, s.consignee, coalesce(s.port_of_loading, s.origin) pol, s.destination pod, s.line_name line, s.vessel_name vessel, s.voyage_no voyage,
           (coalesce(s.pol_etd, s.etd) at time zone 'Asia/Kolkata')::date etd, (coalesce(s.pod_eta, s.eta) at time zone 'Asia/Kolkata')::date eta, s.created_at, (s.closed_at is not null or coalesce(s.lc_closed, false) or coalesce(s.workflow_status, '') = 'Cancelled') shut
      from public.ff_shipments s where s.tenant_id = p_tenant and s.deleted_at is null and not coalesce(s.is_test, false) and (v_dir is null or coalesce(s.booking_type, 'Import') = v_dir)
    union all
    select 'nv', b.id, b.booking_ref, 'NVOCC', b.booking_party_name, b.shipper, b.consignee, b.pol, b.pod, b.shipping_line, b.vessel_name, b.voyage_no, b.etd::date, b.eta::date, b.created_at, coalesce(b.cancelled, false) or coalesce(b.workflow_status, '') in ('Closed', 'Cancelled')
      from public.bookings b where b.tenant_id = p_tenant and b.module = 'nvocc' and not coalesce(b.is_test, false) and (v_dir is null or b.direction ilike v_dir || '%')),
  hit as (
    select b.kind, b.id, w.n, min(f.o) o, (array_agg(f.label order by f.o))[1] label, (array_agg(f.value order by f.o))[1] value
      from words w join f on public._field_has(f.value, f.num, w.w) join b on b.kind = f.kind and b.id = f.id group by 1, 2, 3
    union all
    select b.kind, b.id, w.n, 90, 'Month', trim(initcap(months[w.mon])) from words w join b on w.mon in (extract(month from b.etd), extract(month from b.eta))
     where not exists (select 1 from f where f.kind = b.kind and f.id = b.id and public._field_has(f.value, f.num, w.w))),
  got as (select h.kind, h.id, count(*) n, min(h.o) best, jsonb_agg(jsonb_build_object('label', h.label, 'value', h.value) order by h.n) filter (where h.o >= 5 and h.o < 90) how from hit h group by 1, 2),
  top as (select coalesce(max(n), 0) n from got),
  pick as (select b.*, g.n, g.how, g.best, row_number() over (order by b.shut, g.best, b.created_at desc) r, count(*) over () total
             from got g join b on b.kind = g.kind and b.id = g.id cross join top where g.n = top.n)
  select jsonb_build_object('near', (select n from top) < cardinality(v_use), 'total', coalesce((select max(total) from pick), 0),
      'words', (select jsonb_agg(jsonb_build_object('typed', w.typed, 'word', w.w,
                 'label', (select h.label from hit h join pick p on p.kind = h.kind and p.id = h.id where h.n = w.n group by h.label order by count(*) desc, min(h.o) limit 1)) order by w.n) from words w),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('kind', p.kind, 'id', p.id, 'ref', p.ref, 'type', p.type, 'customer', p.customer, 'pol', p.pol, 'pod', p.pod, 'line', p.line, 'vessel', nullif(concat_ws(' ', p.vessel, p.voyage), ''),
                 'etd', p.etd, 'eta', p.eta, 'how', p.how) order by p.r) from pick p where p.r <= least(greatest(coalesce(p_limit, 5), 1), 50)), '[]')) into v_out;
  return v_out;
end $$;

/* the open company */
create or replace function public.search_bookings(p_q text, p_skip text[] default '{}', p_limit int default 5) returns jsonb language plpgsql stable set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); r jsonb; v_ff uuid[]; v_nv uuid[];
begin
  if v_t is null or not public.ff_rules_tenant(v_t) or public._portal_fenced() then return '{"words": [], "total": 0, "near": false, "rows": []}'; end if;
  r := public._find_bookings(v_t, p_q, p_skip, p_limit); -- row security decides which bookings the person sees
  select array_agg((x ->> 'id')::uuid) filter (where x ->> 'kind' = 'ff'), array_agg((x ->> 'id')::uuid) filter (where x ->> 'kind' = 'nv') into v_ff, v_nv from jsonb_array_elements(r -> 'rows') x;
  return r || jsonb_build_object('rows', coalesce((
    select jsonb_agg(x.x || jsonb_build_object('status', coalesce(a.status, k.status), 'boxes', coalesce(c.boxes, n.boxes)) order by x.o)
      from jsonb_array_elements(r -> 'rows') with ordinality x(x, o)
      left join (select s.ff_id id, s.status from public.rks_booking_stages(v_ff) s where v_ff is not null) a on a.id = (x.x ->> 'id')::uuid
      left join (select s.booking_id id, case when s.closed then 'Closed' else s.status end status from public.kl_stages(v_nv) s where v_nv is not null) k on k.id = (x.x ->> 'id')::uuid
      left join (select t.id, string_agg(t.n || ' x ' || t.size, ', ' order by t.n desc) boxes from (select c.ff_shipment_id id, coalesce(nullif(c.size_type, ''), 'container') size, count(*) n from public.ff_containers c where c.ff_shipment_id = any (v_ff) group by 1, 2) t group by t.id) c on c.id = (x.x ->> 'id')::uuid
      left join (select b.id, coalesce(b.container_qty::text, nullif(b.number_of_containers::text, '')) || ' x ' || coalesce(nullif(b.container_type, ''), 'container') boxes from public.bookings b where b.id = any (v_nv)) n on n.id = (x.x ->> 'id')::uuid), '[]'));
end $$;

revoke all on function public._slip(text, text), public._field_has(text, boolean, text), public._booking_fields(uuid), public._find_bookings(uuid, text, text[], int), public.search_bookings(text, text[], int) from public, anon;
-- the inner ones run with the caller's own rights: row security gives nothing of another company
grant execute on function public._slip(text, text), public._field_has(text, boolean, text), public._booking_fields(uuid), public._find_bookings(uuid, text, text[], int), public.search_bookings(text, text[], int) to authenticated;

insert into public._functions_before (migration, signature, body) values (4003, '(done)', 'select 1');
notify pgrst, 'reload schema';
