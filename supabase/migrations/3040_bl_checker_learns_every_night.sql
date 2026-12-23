/* Siddharth, 24 Dec: "make sure the BL checker learns everyday even if we're not improving it manually or by you".
   Every night (1:20 AM IST), in the database, with nobody involved:
   1. PLACES. Every saved read keeps where each text is printed. Where the value staff have on the booking is printed at the same spot on the same issuer's form on two or more bookings, that spot is
      learned (and dropped again if later BLs stop agreeing: at least 5 right for 1 wrong). A later BL of that form whose box the reader left blank is filled from that spot. A value the reader did read, or a person showed, is never replaced.
   2. MISTAKES. A value the checker filled and a person then removed is never filled again on that booking (at once), and on no booking after staff removed it on two.
   3. It goes back over the open bookings' BLs with blanks, and writes down how it did (bl_learn_runs).
   Not learned on purpose: notify party (banks are printed there), FPOD (it drives detention), and "accept this difference": a real discrepancy must keep showing. */

create table if not exists public.bl_learned_places (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, slot text not null, layout_key text not null, layout_name text, field text not null,
  x int not null, y int not null, bookings_right int not null, bookings_wrong int not null, sample text, off boolean not null default false, off_by text, learned_at timestamptz not null default now(), checked_at timestamptz not null default now(),
  unique (tenant_id, slot, layout_key, field));
create table if not exists public.bl_learned_blocked (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, field text not null, value_key text not null, value text not null, bookings int not null, learned_at timestamptz not null default now(), unique (tenant_id, field, value_key));
create table if not exists public.bl_learn_runs (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, ran_at timestamptz not null default now(), reads int, places int, new_places int, dropped int, tested int, right_n int, blanks int, filled int, files_again int, blocked int, error text);
alter table public.bl_learned_places enable row level security; alter table public.bl_learned_blocked enable row level security; alter table public.bl_learn_runs enable row level security;
create policy "learned places read" on public.bl_learned_places for select to authenticated using (tenant_id = (select public.auth_tenant_id()));
create policy "learned blocked read" on public.bl_learned_blocked for select to authenticated using (tenant_id = (select public.auth_tenant_id()));
create policy "learn runs read" on public.bl_learn_runs for select to authenticated using (tenant_id = (select public.auth_tenant_id()));
revoke insert, update, delete, truncate on public.bl_learned_places, public.bl_learned_blocked, public.bl_learn_runs from anon, authenticated;
revoke select on public.bl_learned_places, public.bl_learned_blocked, public.bl_learn_runs from anon;

create or replace function public._bl_cells(p_layout text) returns table (y int, x int, t text) language sql immutable set search_path to 'public' as $$
  select split_part(ln, '|', 1)::int, split_part(cl, ':', 1)::int, btrim(substr(cl, strpos(cl, ':') + 1))
    from regexp_split_to_table(coalesce(p_layout, ''), E'\n') ln, regexp_split_to_table(substr(ln, strpos(ln, '|') + 1), E'\t') cl
   where ln ~ '^-?\d{1,7}\|' and cl ~ '^-?\d{1,7}:' and split_part(ln, '|', 1)::int > -10000
$$;

/* The latest read of every BL and draft on real bookings, with the form it is printed on. */
create or replace function public._bl_learn_reads(p_tenant uuid) returns table (rid bigint, ff uuid, slot text, lk text, read jsonb) language sql stable security definer set search_path to 'public' as $$
  with a as (select distinct on (c.doc_file_id) c.ff_shipment_id ff, c.slot, c.read from public.bl_checks c where c.tenant_id = p_tenant and c.read ? '_layout' order by c.doc_file_id, c.created_at desc),
       b as (select distinct on (r.doc_file_id) r.ff_shipment_id ff, r.slot, r.read from public.bl_auto_reads r where r.tenant_id = p_tenant and r.outcome = 'read' and r.slot in ('HBL_DRAFT', 'MBL_DRAFT') and r.read ? '_layout' order by r.doc_file_id, r.reader_version desc)
  select row_number() over (), q.ff, replace(q.slot, '_DRAFT', ''), left(q.read ->> '_layout_key', 30), q.read
    from (select * from a union all select * from b) q join public.ff_shipments s on s.id = q.ff
   where s.deleted_at is null and not coalesce(s.is_test, false) and length(q.read ->> '_layout_key') >= 12
$$;

/* Each spot where some booking's own value is printed, looked at on every BL of the same form: is that booking's value there too? */
create or replace function public._bl_learn_eval(p_tenant uuid) returns table (slot text, lk text, f text, x int, y int, ff uuid, rid bigint, t text, ok boolean, was_blank boolean) language sql stable security definer set search_path to 'public' as $$
  with r as materialized (select * from public._bl_learn_reads(p_tenant)),
  c as materialized (select r.rid, r.ff, r.slot, r.lk, k.y, k.x, k.t, public._bl_tight(k.t) tt from r cross join lateral public._bl_cells(r.read ->> '_layout') k where length(k.t) >= 3),
  w as materialized (
    select r.rid, r.ff, r.slot, r.lk, v.f, left(public._bl_tight(split_part(v.bk, ',', 1)), 10) bk,
           nullif(btrim(coalesce(r.read ->> v.f, '')), '') is null or exists (select 1 from jsonb_array_elements(case jsonb_typeof(r.read -> '_learned') when 'array' then r.read -> '_learned' else '[]' end) l where l ->> 'field' = v.f) blank
      from r join public.ff_shipments s on s.id = r.ff
      cross join lateral (values ('pol', coalesce(nullif(s.port_of_loading, ''), s.origin)), ('pod', s.destination), ('vessel', s.vessel_name), ('voyage', s.voyage_no), ('shipper', s.shipper), ('consignee', s.consignee)) v(f, bk)
     where length(public._bl_tight(split_part(v.bk, ',', 1))) >= 4 and not (r.slot = 'MBL' and v.f in ('shipper', 'consignee'))),
  h as materialized (select distinct w.slot, w.lk, w.f, c.x, c.y from w join c on c.rid = w.rid and case when w.f = 'voyage' then c.tt like '%' || w.bk else c.tt like w.bk || '%' end)
  select p.slot, p.lk, p.f, p.x, p.y, w.ff, w.rid, k.t, case when w.f = 'voyage' then k.tt like '%' || w.bk else k.tt like w.bk || '%' end, w.blank
    from h p join w on w.slot = p.slot and w.lk = p.lk and w.f = p.f
    cross join lateral (select c.t, c.tt from c where c.rid = w.rid and abs(c.x - p.x) <= 8 and abs(c.y - p.y) <= 5 order by abs(c.y - p.y) + abs(c.x - p.x) limit 1) k
$$;

/* The text at a learned spot as a value, or null when it does not look like one. */
create or replace function public._bl_learned_value(p_tenant uuid, p_field text, p_text text) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare v text := nullif(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')), '');
begin
  if v is null or public._bl_heading(v) then return null; end if;
  if p_field = 'voyage' then v := substring(upper(v) from '([A-Z0-9]{3,12})\s*$'); if v is null or v !~ '\d' or v ~ '^\d{7,}$' then return null; end if;
  elsif p_field = 'vessel' then v := btrim(regexp_replace(v, '\s*[-/ ]\s*[A-Za-z0-9]*\d[A-Za-z0-9]*\s*$', ''));
    if v !~* '[A-Z]{3}' or v ~ '\d{4}' or not exists (select 1 from public.ff_shipments s where s.tenant_id = p_tenant and public._bl_tight(s.vessel_name) = public._bl_tight(v)) and not exists (select 1 from public.vessels x where public._bl_tight(x.name) = public._bl_tight(v)) then return null; end if;
  elsif p_field in ('pol', 'pod') then
    if v !~* '[A-Z]{4}' or v ~ '\d{4}' or v ~* '\m(PVT|LTD|LIMITED|LLC|AGENCY|LOGISTICS|SHIPPING|CHARGES?|FREIGHT)\M'
       or not exists (select 1 from public.ff_shipments s cross join lateral (values (s.port_of_loading), (s.origin), (s.destination)) n(p) where s.tenant_id = p_tenant and s.deleted_at is null and length(public._bl_tight(split_part(n.p, ',', 1))) >= 4 and public._bl_tight(v) like left(public._bl_tight(split_part(n.p, ',', 1)), 10) || '%')
      and not exists (select 1 from public.sea_ports p where length(public._bl_tight(p.name)) >= 4 and public._bl_tight(v) like public._bl_tight(p.name) || '%') then return null; end if;
  else if v !~* '[A-Z]{3}' or v ~ '@' or v ~* '\m(TEL|PHONE|FAX|GST|PAN|IEC)\M' or length(v) < 5 then return null; end if;
  end if;
  return v;
end $$;

/* A read with its blanks filled from the learned spots. Never replaces a value read or shown; a failure here leaves the read as it was. */
create or replace function public._bl_fill_learned(p_tenant uuid, p_slot text, p_read jsonb) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare r jsonb := p_read; p record; v text; k text; v_list jsonb := '[]'::jsonb;
begin
  if r is null or jsonb_typeof(r) <> 'object' then return p_read; end if;
  foreach k in array array['pol', 'pod', 'fpod', 'vessel'] loop
    if nullif(r ->> k, '') is not null and not exists (select 1 from jsonb_array_elements(case jsonb_typeof(r -> '_taught') when 'array' then r -> '_taught' else '[]' end) t where t ->> 'field' = k)
       and (public._bl_heading(r ->> k) or exists (select 1 from public.bl_learned_blocked b where b.tenant_id = p_tenant and b.field = k and b.value_key = public._bl_tight(r ->> k))) then r := r || jsonb_build_object(k, null); end if;
  end loop;
  if length(coalesce(r ->> '_layout_key', '')) < 12 or coalesce(r ->> '_layout', '') = '' then return r; end if;
  for p in select l.id, l.field, l.x, l.y from public.bl_learned_places l where l.tenant_id = p_tenant and l.slot = replace(p_slot, '_DRAFT', '') and l.layout_key = left(r ->> '_layout_key', 30) and not l.off loop
    if nullif(btrim(coalesce(r ->> p.field, '')), '') is not null then continue; end if;
    select public._bl_learned_value(p_tenant, p.field, c.t) into v from public._bl_cells(r ->> '_layout') c where length(c.t) >= 3 and abs(c.x - p.x) <= 8 and abs(c.y - p.y) <= 5 order by abs(c.y - p.y) + abs(c.x - p.x) limit 1;
    if v is null or exists (select 1 from public.bl_learned_blocked b where b.tenant_id = p_tenant and b.field = p.field and b.value_key = public._bl_tight(v)) then continue; end if;
    r := r || jsonb_build_object(p.field, v); v_list := v_list || jsonb_build_object('field', p.field, 'text', v, 'place', p.id);
  end loop;
  if jsonb_array_length(v_list) > 0 then
    r := r || jsonb_build_object('_learned', (select coalesce(jsonb_agg(o), '[]'::jsonb) from jsonb_array_elements(case jsonb_typeof(p_read -> '_learned') when 'array' then p_read -> '_learned' else '[]' end) o where not exists (select 1 from jsonb_array_elements(v_list) n where n ->> 'field' = o ->> 'field')) || v_list);
  end if;
  return r;
exception when others then return p_read;
end $$;

create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'swap % : %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.swap('public.save_bl_check(uuid,jsonb,text)', '  select * into s from public.ff_shipments where id = f.ff_shipment_id;', '  p_read := public._bl_fill_learned(f.tenant_id, f.slot, p_read);
  select * into s from public.ff_shipments where id = f.ff_shipment_id;');
/* a person took this value off this booking: the checker does not put it back */
select pg_temp.swap('public.bl_sync_apply(uuid,jsonb,text,uuid,uuid,jsonb,jsonb)', '    if nullif(trim(coalesce(cur, '''')), '''') is not null then continue; end if;', '    if nullif(trim(coalesce(cur, '''')), '''') is not null then continue; end if;
    if coalesce(p_source, ''auto'') in (''auto'', ''server'') and (exists (select 1 from public.audit_log a where a.record_id = p_ff and a.table_name = ''ff_shipments'' and a.action = ''UPDATE'' and a.actor_id is not null and a.old_data ->> k = trim(v) and a.new_data ->> k is distinct from trim(v))
         or exists (select 1 from public.bl_learned_blocked b where b.tenant_id = s.tenant_id and b.field = case k when ''port_of_loading'' then ''pol'' when ''destination'' then ''pod'' when ''vessel_name'' then ''vessel'' else k end and b.value_key = public._bl_tight(v))) then
      v_refused := v_refused || jsonb_build_object(k, ''staff removed this value before''); continue; end if;');

create or replace function public._bl_reads_learned_trg() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.read is not null and new.slot in ('HBL_DRAFT', 'MBL_DRAFT') then new.read := public._bl_fill_learned(new.tenant_id, new.slot, new.read); end if;
  return new;
end $$;
create trigger zz_bl_reads_learned before insert or update of read on public.bl_auto_reads for each row execute function public._bl_reads_learned_trg();

create or replace function public.bl_learn_daily() returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare t record; f record; v_before int; v_new int; v_drop int; v_again int; v_filled int; v_block int; v_read jsonb; v_out jsonb := '[]'::jsonb; v_claims text := current_setting('request.jwt.claims', true); v_err text;
begin
  for t in select distinct c.tenant_id from public.bl_checks c loop
    v_again := 0; v_filled := 0; v_new := 0; v_drop := 0; v_block := 0; v_err := null;
    begin
      drop table if exists pg_temp._ble; create temp table _ble on commit drop as select * from public._bl_learn_eval(t.tenant_id);
      drop table if exists pg_temp._blp; create temp table _blp on commit drop as
        select distinct on (q.slot, q.lk, q.f) q.* from (select e.slot, e.lk, e.f, e.x, e.y, count(distinct e.ff) filter (where e.ok)::int good, count(distinct e.ff) filter (where not e.ok)::int bad, min(e.t) filter (where e.ok) sample from pg_temp._ble e group by 1, 2, 3, 4, 5) q
         where q.good >= 2 and q.bad * 5 <= q.good order by q.slot, q.lk, q.f, q.good - q.bad desc, q.good desc, q.y desc, q.x;
      delete from public.bl_learned_places l where l.tenant_id = t.tenant_id and not l.off and not exists (select 1 from pg_temp._blp p where p.slot = l.slot and p.lk = l.layout_key and p.f = l.field);
      get diagnostics v_drop = row_count;
      select count(*) into v_before from public.bl_learned_places where tenant_id = t.tenant_id;
      insert into public.bl_learned_places as l (tenant_id, slot, layout_key, layout_name, field, x, y, bookings_right, bookings_wrong, sample)
      select t.tenant_id, p.slot, p.lk, (select left(r.read ->> '_layout_name', 120) from public._bl_learn_reads(t.tenant_id) r where r.lk = p.lk and r.slot = p.slot limit 1), p.f, p.x, p.y, p.good, p.bad, left(p.sample, 200) from pg_temp._blp p
      on conflict (tenant_id, slot, layout_key, field) do update set x = excluded.x, y = excluded.y, bookings_right = excluded.bookings_right, bookings_wrong = excluded.bookings_wrong, sample = excluded.sample, checked_at = now();
      select count(*) - v_before into v_new from public.bl_learned_places where tenant_id = t.tenant_id;

      insert into public.bl_learned_blocked as b (tenant_id, field, value_key, value, bookings)
      select t.tenant_id, z.f, z.vk, z.val, z.n from (
        select q.f, q.col, q.vk, min(q.v) val, count(distinct q.ff)::int n from (
          select g.ff_shipment_id ff, case e.key when 'port_of_loading' then 'pol' when 'destination' then 'pod' when 'vessel_name' then 'vessel' else e.key end f, e.key col, e.value v, public._bl_tight(e.value) vk
            from public.bl_sync_log g cross join lateral jsonb_each_text(g.after) e
           where g.tenant_id = t.tenant_id and g.source in ('auto', 'server') and e.key in ('port_of_loading', 'destination', 'fpod', 'vessel_name') and public._bl_tight(e.value) is not null
             and exists (select 1 from public.audit_log a where a.record_id = g.ff_shipment_id and a.table_name = 'ff_shipments' and a.action = 'UPDATE' and a.actor_id is not null and a.changed_at > g.created_at and a.old_data ->> e.key = e.value and a.new_data ->> e.key is distinct from e.value)) q
         group by q.f, q.col, q.vk having count(distinct q.ff) >= 2) z
       where not exists (select 1 from public.ff_shipments s where s.tenant_id = t.tenant_id and s.deleted_at is null and public._bl_tight(to_jsonb(s) ->> z.col) = z.vk)
      on conflict (tenant_id, field, value_key) do update set bookings = excluded.bookings;
      select count(*) into v_block from public.bl_learned_blocked where tenant_id = t.tenant_id;

      perform set_config('request.jwt.claims', '{"role":"service_role"}', true); perform set_config('request.jwt.claim.role', 'service_role', true); perform set_config('app.bl_server', '1', true); perform set_config('app.bl_quiet', '1', true);
      for f in select l.doc_file_id, l.slot, c.read, c.method from public.bl_auto_latest_files l cross join lateral (select k.read, k.method, k.confirmed_at from public.bl_checks k where k.doc_file_id = l.doc_file_id order by k.created_at desc limit 1) c
                where l.tenant_id = t.tenant_id and l.slot in ('HBL', 'MBL') and c.confirmed_at is null loop
        v_read := public._bl_fill_learned(t.tenant_id, f.slot, f.read);
        if v_read is distinct from f.read and v_read -> '_learned' is distinct from f.read -> '_learned' then
          begin perform public.save_bl_check(f.doc_file_id, v_read, f.method); v_again := v_again + 1; v_filled := v_filled + jsonb_array_length(v_read -> '_learned') - coalesce(jsonb_array_length(f.read -> '_learned'), 0);
          exception when others then v_err := left(sqlerrm, 300); end;
        end if;
      end loop;
      perform set_config('app.bl_server', '', true); perform set_config('app.bl_quiet', '', true); perform set_config('request.jwt.claims', coalesce(v_claims, ''), true); perform set_config('request.jwt.claim.role', '', true);
      insert into public.bl_learn_runs (tenant_id, ran_at, reads, places, new_places, dropped, tested, right_n, blanks, filled, files_again, blocked, error)
      select t.tenant_id, clock_timestamp(), (select count(*) from public._bl_learn_reads(t.tenant_id)), (select count(*) from public.bl_learned_places where tenant_id = t.tenant_id and not off), v_new, v_drop,
             count(*), count(*) filter (where e.ok), count(*) filter (where e.was_blank), v_filled, v_again, v_block, v_err
        from pg_temp._ble e join pg_temp._blp p on p.slot = e.slot and p.lk = e.lk and p.f = e.f and p.x = e.x and p.y = e.y;
    exception when others then
      v_err := left(sqlerrm, 300); insert into public.bl_learn_runs (tenant_id, ran_at, error) values (t.tenant_id, clock_timestamp(), v_err);
    end;
    v_out := v_out || (select jsonb_build_object('places', r.places, 'new', r.new_places, 'right', r.right_n, 'tested', r.tested, 'filled', r.filled, 'files', r.files_again, 'blocked', r.blocked, 'error', r.error) from public.bl_learn_runs r where r.tenant_id = t.tenant_id order by r.ran_at desc limit 1);
  end loop;
  delete from public.bl_learn_runs where ran_at < now() - interval '400 days';
  return v_out;
end $$;

create or replace function public.bl_learned_place_off(p_id uuid, p_off boolean) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can change what the BL checker learned.' using errcode = 'insufficient_privilege'; end if;
  update public.bl_learned_places set off = coalesce(p_off, true), off_by = case when coalesce(p_off, true) then (select name from public.profiles where id = auth.uid()) end where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That place does not exist any more.' using errcode = 'no_data_found'; end if;
end $$;

do $g$ declare f text; begin foreach f in array array['_bl_cells(text)','_bl_learn_reads(uuid)','_bl_learn_eval(uuid)','_bl_learned_value(uuid,text,text)','_bl_fill_learned(uuid,text,jsonb)','_bl_reads_learned_trg()','bl_learn_daily()'] loop execute 'revoke execute on function public.' || f || ' from public, anon, authenticated'; end loop; end $g$;
revoke execute on function public.bl_learned_place_off(uuid, boolean) from public, anon; grant execute on function public.bl_learned_place_off(uuid, boolean) to authenticated;
select cron.schedule('bl-learn-daily', '50 19 * * *', 'select public.bl_learn_daily()');

do $t$
declare o jsonb; o2 jsonb; n int; b uuid; r jsonb; v_t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; t0 timestamptz := clock_timestamp(); v_text text;
begin
  begin
    o := public.bl_learn_daily();
    if exists (select 1 from jsonb_array_elements(o) x where x ->> 'error' is not null) then raise exception 'L1 %', o; end if;
    select count(*) into n from public.bl_learned_places where tenant_id = v_t; if n < 10 then raise exception 'L2 % %', n, o; end if;
    if exists (select 1 from public.bl_learned_places where field in ('notify_party', 'fpod')) then raise exception 'L3'; end if;
    o2 := public.bl_learn_daily(); if (select sum((x ->> 'files')::int) from jsonb_array_elements(o2) x) <> 0 then raise exception 'L4 not settled % then %', o, o2; end if;
    /* every value it filled is the booking's own */
    select count(*), string_agg(right(s.ref, 2) || ' ' || c.slot || ' ' || (l ->> 'field') || '=' || (l ->> 'text'), '; ') into n, v_text from public.bl_checks c join public.ff_shipments s on s.id = c.ff_shipment_id cross join lateral jsonb_array_elements(c.read -> '_learned') l
     where c.read ? '_learned' and not coalesce(public._bl_tight(l ->> 'text') like '%' || left(public._bl_tight(split_part(case l ->> 'field' when 'pol' then coalesce(nullif(s.port_of_loading, ''), s.origin) when 'pod' then s.destination when 'vessel' then s.vessel_name when 'voyage' then s.voyage_no when 'shipper' then s.shipper else s.consignee end, ',', 1)), 10) || '%', false);
    if n > 0 then raise exception 'L5 % : %', v_text, o; end if;
    /* a value a person removed is not put back */
    select id into b from public.ff_shipments where ref = 'RKSF2627000033';
    perform set_config('request.jwt.claims', '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}', true); update public.profiles set active_tenant_id = v_t where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; perform set_config('app.auth_tenant_c', '', true);
    update public.ff_shipments set fpod = 'ICD TUMB' where id = b; update public.ff_shipments set fpod = null where id = b;
    r := public.bl_sync_apply(b, '{"fpod":"ICD TUMB"}'); if r -> 'refused' ->> 'fpod' is null then raise exception 'L6 %', r; end if;
    r := public.bl_sync_apply(b, '{"fpod":"MUNDRA"}'); if r -> 'written' ->> 'fpod' is distinct from 'MUNDRA' then raise exception 'L7 %', r; end if;
    perform set_config('request.jwt.claims', '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}', true); perform set_config('app.auth_tenant_c', '', true);
    begin perform public.bl_learned_place_off((select id from public.bl_learned_places limit 1), true); raise exception 'L8'; exception when insufficient_privilege then null; end;
    if extract(epoch from clock_timestamp() - t0) > 60 then raise exception 'L9 slow'; end if;
    raise exception 'TESTS_OK % in % s', o, round(extract(epoch from clock_timestamp() - t0)::numeric, 1);
  exception when others then if sqlerrm not like 'TESTS_OK%' then raise; end if; end;
end $t$;
