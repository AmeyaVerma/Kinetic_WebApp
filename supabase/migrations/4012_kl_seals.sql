-- 4012 · Seals of ours per depot, Kinetic only (Siddharth, 28 Dec: "see which depot has how many seals of ours; if a depot has no seals, no CRO can be issued in their name";
--   "M&R will put in the number of seals currently once, then it is calculated with containers released"; "add seals with date of sent"; "notified as soon as there are 10 or less, continuously")
-- kl_seal_entries: what M&R types. count = how many are there now; add = a lot sent, with the date it was sent. Nothing is changed or deleted: a wrong number is counted again, with the reason.
-- Seals now = the last count + sent since - containers released from that depot since. Released = the depot gate-out (container_events), or the typed "Empty picked up" date when
--   that made no gate-out; one seal per container. The depot is the CRO's, else the booking's, else Fleet's. On the day of the count itself only what is typed after the count is taken off. A date taken back gives the seal back.
-- No seals: a CRO of that depot is refused, here and on the screen, and so is the typed "CRO issued" date. A depot nobody has counted yet is not blocked; the page and the CRO say it.
-- 10 or fewer: the Admins and the M&R people are told at once and at every further release, and every morning again until seals are sent.
-- RKS and Fedrex: refused, nothing changes. Undo: 4012_undo.sql (stops when seals were typed)
do $once$ begin if exists (select 1 from public._functions_before where migration = 4012 and signature = '(done)') then raise exception '4012 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again

create table public.kl_seal_entries (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), depot_id uuid not null references public.empty_depots(id) on delete restrict,
  kind text not null check (kind in ('count', 'add')), qty int not null check (qty between 0 and 100000 and (kind = 'count' or qty > 0)), on_date date not null, note text check (length(note) <= 300),
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default clock_timestamp());
create index kl_seal_entries_depot on public.kl_seal_entries (tenant_id, depot_id, created_at desc);
create table public.kl_seal_told (depot_id uuid primary key references public.empty_depots(id) on delete cascade, seals int not null, at timestamptz not null default now());
alter table public.kl_seal_entries enable row level security; alter table public.kl_seal_told enable row level security;
revoke all on public.kl_seal_entries, public.kl_seal_told from public, anon, authenticated; -- only through the functions below
create function public._kl_seal_keep() returns trigger language plpgsql set search_path to 'public' as $$ begin
  raise exception 'Seal entries are kept. Count the seals again instead.' using errcode = 'restrict_violation'; end $$;
create trigger kl_seal_keep before update or delete on public.kl_seal_entries for each row execute function public._kl_seal_keep();

/* the depot a booking's container leaves from: its CRO's (the one that fits Fleet's depot when there are several), else the booking's pick-up depot, else where Fleet has the container.
   Fleet comes last: a container's place there can be out of date, and the seal is handed out on the CRO. */
create function public._kl_seal_depot(p_booking uuid, p_fleet uuid) returns uuid language sql stable security definer set search_path to 'public' as $$
  select public._depot_now(coalesce((select k.depot_id from public.cro_documents k where k.booking_id = p_booking and k.status = 'Issued' and k.voided_at is null and k.depot_id is not null
      order by (public._depot_now(k.depot_id) is not distinct from public._depot_now(p_fleet)) desc, k.issued_at desc limit 1), (select b.depot_id from public.bookings b where b.id = p_booking), p_fleet)) $$;

/* every container released from a depot: the gate-out, or the typed date when there is no gate-out for it */
create function public._kl_seal_out(p_ten uuid, p_from date) returns table (depot_id uuid, booking_id uuid, container_no text, d date, typed_at timestamptz) language sql stable security definer set search_path to 'public' as $$
  select public._kl_seal_depot(e.booking_id, e.depot_id), e.booking_id, c.container_no, public.kl_local_date(e.event_at), e.created_at from public.container_events e join public.containers c on c.id = e.container_id
   where e.tenant_id = p_ten and e.event = 'gate_out_depot' and e.cancelled_at is null and e.booking_id is not null and e.event_at >= (p_from - 1)
  union all
  select public._kl_seal_depot(b.id, null), b.id, m.container_no, public.kl_local_date(m.completed_at), m.created_at
    from public.container_activity_marks m join public.bookings b on b.id = m.booking_id
   where b.tenant_id = p_ten and b.module = 'nvocc' and m.key = 'gate_out' and m.completed_at >= (p_from - 1)
     and not exists (select 1 from public.container_events e join public.containers c on c.id = e.container_id where e.booking_id = b.id and e.event = 'gate_out_depot' and e.cancelled_at is null
                        and upper(regexp_replace(c.container_no, '\s', '', 'g')) = upper(regexp_replace(m.container_no, '\s', '', 'g'))) $$;

/* seals now, for every depot that was counted */
create function public._kl_seals(p_ten uuid) returns table (depot_id uuid, counted int, counted_on date, counted_by text, added int, used int, seals int, last_sent date) language sql stable security definer set search_path to 'public' as $$
  with e as (select public._depot_now(x.depot_id) dep, x.* from public.kl_seal_entries x where x.tenant_id = p_ten),
  c as (select distinct on (e.dep) e.dep, e.qty, e.on_date, e.created_by_name, e.created_at from e where e.kind = 'count' order by e.dep, e.created_at desc),
  o as (select c.dep, count(*)::int n from c join public._kl_seal_out(p_ten, (select min(on_date) from c)) z on z.depot_id = c.dep and (z.d > c.on_date or (z.d = c.on_date and z.typed_at > c.created_at)) group by c.dep),
  a as (select c.dep, sum(e.qty)::int n from c join e on e.dep = c.dep and e.kind = 'add' and e.created_at > c.created_at group by c.dep)
  select c.dep, c.qty, c.on_date, c.created_by_name, coalesce(a.n, 0), coalesce(o.n, 0), c.qty + coalesce(a.n, 0) - coalesce(o.n, 0), (select max(e.on_date) from e where e.dep = c.dep and e.kind = 'add')
    from c left join o on o.dep = c.dep left join a on a.dep = c.dep $$;

/* why no CRO may go out on this depot; empty = it may */
create function public._kl_seal_problem(p_ten uuid, p_depot uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select 'No seals of ours at ' || d.name || '. No CRO can be issued on this depot until M&R adds seals (Free days & M&R, Seals), or choose another depot.'
    from public._kl_seals(p_ten) s join public.empty_depots d on d.id = s.depot_id where s.depot_id = public._depot_now(p_depot) and s.seals <= 0 $$;

create function public.tg_kl_seal_gate_cro() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v text; v_new boolean;
begin
  if tg_table_name = 'cro_documents' then
    if tg_op = 'UPDATE' then v_new := old.status is distinct from 'Issued' or old.depot_id is distinct from new.depot_id; else v_new := true; end if;
    if new.status is distinct from 'Issued' or new.voided_at is not null or not v_new or not public.kl_tenant(new.tenant_id) then return new; end if;
    v := public._kl_seal_problem(new.tenant_id, coalesce(new.depot_id, (select b.depot_id from public.bookings b where b.id = new.booking_id)));
  else -- the typed "CRO issued" date; one from before the seals were counted is history
    if new.key <> 'cro_issued' or new.completed_at is null or not public.kl_tenant(new.tenant_id) then return new; end if;
    if tg_op = 'UPDATE' then if old.completed_at is not distinct from new.completed_at then return new; end if; end if;
    select public._kl_seal_problem(new.tenant_id, b.depot_id) into v from public.bookings b join public._kl_seals(new.tenant_id) s on s.depot_id = public._depot_now(b.depot_id)
     where b.id = new.booking_id and public.kl_local_date(new.completed_at) >= s.counted_on;
  end if;
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  return new;
end $$;
create trigger kl_seal_gate_cro before insert or update of status, depot_id on public.cro_documents for each row execute function public.tg_kl_seal_gate_cro();
create trigger kl_seal_gate_cro before insert or update of completed_at on public.container_activity_marks for each row when (new.key = 'cro_issued') execute function public.tg_kl_seal_gate_cro();

/* who is told: the Admins, the container people, and staff with the right to work on M&R */
create function public._kl_seal_people(p_ten uuid) returns setof uuid language sql stable security definer set search_path to 'public' as $$
  select m.user_id from public.memberships m where m.tenant_id = p_ten and (m.role = 'admin' or public.holds_staff(m.user_id, p_ten, 'mnr.jobs.use') or public.holds_staff(m.user_id, p_ten, 'mnr.fleet.use'))
  union select public._container_notice_to(p_ten, true) $$;

/* told at once, once per number: 10, 9, 8 ... Nothing here can stop the release itself. */
create function public.tg_kl_seal_told() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare s record; u uuid; v_ten uuid := new.tenant_id;
begin
  if not public.kl_tenant(v_ten) then return null; end if;
  for s in select z.depot_id, z.seals, d.name from public._kl_seals(v_ten) z join public.empty_depots d on d.id = z.depot_id left join public.kl_seal_told t on t.depot_id = z.depot_id where t.seals is distinct from z.seals loop
    insert into public.kl_seal_told (depot_id, seals) values (s.depot_id, s.seals) on conflict (depot_id) do update set seals = excluded.seals, at = now();
    if s.seals <= 10 then
      for u in select public._kl_seal_people(v_ten) loop
        perform public.notify_user(v_ten, u, 'seals_low', case when s.seals <= 0 then 'No seals left at ' else s.seals || case when s.seals = 1 then ' seal' else ' seals' end || ' left at ' end || s.name,
          case when s.seals <= 0 then 'No CRO can be issued on this depot until seals are added.' else 'Send seals to this depot. At 0 no CRO can be issued on it.' end, '/free-days?tab=seals');
      end loop;
    end if;
  end loop;
  return null;
exception when others then raise warning '4012: seals not checked: %', sqlerrm; return null;
end $$;
-- at the end of the save, so ten boxes released together make one message
create constraint trigger kl_seal_told after insert or update on public.container_events deferrable initially deferred for each row when (new.event = 'gate_out_depot') execute function public.tg_kl_seal_told();
create constraint trigger kl_seal_told after insert or update on public.container_activity_marks deferrable initially deferred for each row when (new.key = 'gate_out') execute function public.tg_kl_seal_told();
create constraint trigger kl_seal_told after insert on public.kl_seal_entries deferrable initially deferred for each row execute function public.tg_kl_seal_told();

/* every morning until seals are sent */
create function public.kl_seal_remind() returns int language plpgsql security definer set search_path to 'public' as $$
declare t record; r record; u uuid; n int := 0;
begin
  for t in select id from public.tenants where public.kl_tenant(id) loop
    select count(*) c, string_agg(d.name || ' (' || greatest(s.seals, 0) || ')', ', ' order by s.seals, d.name) l into r from public._kl_seals(t.id) s join public.empty_depots d on d.id = s.depot_id where s.seals <= 10 and coalesce(d.status, '') <> 'Inactive';
    continue when r.c = 0;
    for u in select public._kl_seal_people(t.id) loop
      perform public.notify_user(t.id, u, 'seals_low', r.c || case when r.c = 1 then ' depot has' else ' depots have' end || ' 10 seals or fewer', left(r.l, 300), '/free-days?tab=seals'); n := n + 1; end loop;
  end loop;
  return n;
end $$;

create function public._kl_seal_right(p_edit boolean) returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public.auth_tenant_id();
begin
  if v is null or not public.kl_tenant(v) or not public.is_staff() then raise exception 'Seals are kept for Kinetic only.' using errcode = 'insufficient_privilege'; end if;
  if p_edit and not public.can_write_mnr() then raise exception 'Only M&R or an Admin can change the seals.' using errcode = 'insufficient_privilege'; end if;
  if not (public.can_read_mnr() or public.can_read_nvocc() or public.can('kl.equipment.use')) then raise exception 'You cannot open the seals.' using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;

create function public.kl_seals() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public._kl_seal_right(false);
begin
  return jsonb_build_object('can_edit', public.can_write_mnr(), 'depots', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'city', d.city, 'seals', s.seals, 'counted', s.counted, 'counted_on', s.counted_on, 'counted_by', s.counted_by,
      'added', s.added, 'used', s.used, 'last_sent', s.last_sent) order by s.seals nulls last, d.name), '[]')
    from public.empty_depots d left join public._kl_seals(v) s on s.depot_id = d.id where d.tenant_id = v and d.merged_into is null and (s.depot_id is not null or coalesce(d.status, '') <> 'Inactive')),
    'no_depot', (select count(*) from public._kl_seal_out(v, (select min(e.on_date) from public.kl_seal_entries e where e.tenant_id = v and e.kind = 'count')) z where z.depot_id is null));
end $$;

create function public.kl_seal_save(p_depot uuid, p_kind text, p_qty int, p_on date, p_note text default null) returns int language plpgsql security definer set search_path to 'public' as $$
declare v uuid := public._kl_seal_right(true); v_note text := nullif(btrim(p_note), ''); v_had boolean; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_dep uuid := public._depot_now(p_depot);
begin
  if not exists (select 1 from public.empty_depots where id = v_dep and tenant_id = v) then raise exception 'That depot does not exist.' using errcode = 'no_data_found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('seals:' || v_dep, 0));
  v_had := exists (select 1 from public._kl_seals(v) s where s.depot_id = v_dep);
  if p_kind is null or p_kind not in ('count', 'add') then raise exception 'Choose count or add.' using errcode = 'restrict_violation'; end if;
  if p_qty is null or p_qty < 0 or p_qty > 100000 or (p_kind = 'add' and p_qty = 0) then raise exception 'Type how many seals, as a whole number.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'count' then p_on := v_today; elsif p_on is null then raise exception 'Type the date the seals were sent.' using errcode = 'restrict_violation'; end if;
  if p_on > v_today then raise exception 'The date the seals were sent is in the future.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'add' and not v_had then raise exception 'Type the number of seals at this depot first.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'count' and v_had and length(coalesce(v_note, '')) < 5 then raise exception 'Write why the seals are counted again.' using errcode = 'restrict_violation'; end if;
  insert into public.kl_seal_entries (tenant_id, depot_id, kind, qty, on_date, note, created_by_name) values (v, v_dep, p_kind, p_qty, p_on, v_note, (select name from public.profiles where id = auth.uid()));
  return (select s.seals from public._kl_seals(v) s where s.depot_id = v_dep);
end $$;

/* what was typed and which containers took a seal, newest first */
create function public.kl_seal_history(p_depot uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public._kl_seal_right(false); v_dep uuid := public._depot_now(p_depot); v_from date;
begin
  select min(e.on_date) into v_from from public.kl_seal_entries e where e.tenant_id = v and public._depot_now(e.depot_id) = v_dep and e.kind = 'count';
  return (select coalesce(jsonb_agg(z.j order by z.d desc, z.t desc), '[]') from (select * from (
    select e.on_date d, e.created_at t, jsonb_build_object('kind', e.kind, 'qty', e.qty, 'on', e.on_date, 'note', e.note, 'by', e.created_by_name, 'at', e.created_at) j from public.kl_seal_entries e where e.tenant_id = v and public._depot_now(e.depot_id) = v_dep
    union all
    select o.d, o.typed_at, jsonb_build_object('kind', 'out', 'qty', 1, 'on', o.d, 'container', o.container_no, 'booking', b.booking_ref, 'at', o.typed_at) from public._kl_seal_out(v, v_from) o join public.bookings b on b.id = o.booking_id where o.depot_id = v_dep) q
    order by q.d desc, q.t desc limit 500) z);
end $$;

do $g$ declare f text; begin
  foreach f in array array['_kl_seal_keep()', '_kl_seal_depot(uuid,uuid)', '_kl_seal_out(uuid,date)', '_kl_seals(uuid)', '_kl_seal_problem(uuid,uuid)', 'tg_kl_seal_gate_cro()', '_kl_seal_people(uuid)', 'tg_kl_seal_told()', 'kl_seal_remind()', '_kl_seal_right(boolean)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  foreach f in array array['kl_seals()', 'kl_seal_save(uuid,text,int,date,text)', 'kl_seal_history(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop;
  if to_regprocedure('cron.schedule(text,text,text)') is not null then perform cron.schedule('kl-seal-low', '41 3 * * *', 'select public.kl_seal_remind()'); end if;
end $g$;
insert into public._functions_before (migration, signature, body) values (4012, '(done)', 'select 1');
notify pgrst, 'reload schema';
