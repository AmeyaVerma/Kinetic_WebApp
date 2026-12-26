-- A second run stops here and changes nothing; 3737_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3737 and signature = '(done)') then raise exception '3737 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3737 The container's own record follows the work (test of the join, 26 Dec). Kinetic only by its data; nothing on a screen has to change.
--   1. The VGM is declared in booking_vgm, but the papers list, the cut-offs and the missing-papers rule read booking_containers.vgm_kg, which nothing filled: a declared VGM
--      stood as missing and stopped the Tax Invoice. The declaration is now copied to the booking's container, whichever of the two is entered first.
--   2. Closing a booking frees its containers, but left the port and depot of before the trip, so a container back at the far port was offered here. It now stands where it came back:
--      the port of discharge and the booking's return depot. A container whose empty return was entered as a fleet movement has its place from there already and is left alone.
--   3. Containers of a depot that was merged into another stayed with the old, inactive depot and could not be picked. They go with the merge, and those left behind go now.
--      An open CRO goes along too, except where the booking has an open CRO of that size at the depot it would come to (only one may be open per booking, size and depot):
--      it then stays open at its old depot, nothing is voided, and a pick-up, from the merged depot or without a depot named, finds the newest of the two.
--      The screens read such a CRO at the depot it was merged into (loadBookingBoxes).
--   4. A CRO issued again for another depot got the number of the one it replaces. The version counts every CRO of that size on the booking.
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

-- 1. VGM
create or replace function public.kl_vgm_to_box() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_op <> 'INSERT' then
    update public.booking_containers k set vgm_kg = null, vgm_by = null from public.containers c
     where k.booking_id = old.booking_id and c.id = k.container_id and c.container_no = upper(regexp_replace(old.container_no, '[^A-Za-z0-9]', '', 'g')) and k.vgm_kg = old.weight_kg;
  end if;
  if tg_op <> 'DELETE' then
    update public.booking_containers k set vgm_kg = new.weight_kg, vgm_by = new.declared_by from public.containers c
     where k.booking_id = new.booking_id and c.id = k.container_id and c.container_no = upper(regexp_replace(new.container_no, '[^A-Za-z0-9]', '', 'g'));
  end if;
  return null;
end $function$;
create or replace function public.kl_box_takes_vgm() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.vgm_kg is null then
    select v.weight_kg, v.declared_by into new.vgm_kg, new.vgm_by from public.booking_vgm v join public.containers c on c.id = new.container_id
     where v.booking_id = new.booking_id and upper(regexp_replace(v.container_no, '[^A-Za-z0-9]', '', 'g')) = c.container_no order by v.declared_at desc limit 1;
  end if;
  return new;
end $function$;
revoke all on function public.kl_vgm_to_box(), public.kl_box_takes_vgm() from public, anon, authenticated;
drop trigger if exists zz_kl_vgm_to_box on public.booking_vgm;
create trigger zz_kl_vgm_to_box after insert or update or delete on public.booking_vgm for each row execute function public.kl_vgm_to_box();
drop trigger if exists aa_kl_box_takes_vgm on public.booking_containers;
create trigger aa_kl_box_takes_vgm before insert on public.booking_containers for each row execute function public.kl_box_takes_vgm();
update public.booking_containers k set vgm_kg = v.weight_kg, vgm_by = v.declared_by from public.booking_vgm v, public.containers c
 where k.vgm_kg is null and v.booking_id = k.booking_id and c.id = k.container_id and c.container_no = upper(regexp_replace(v.container_no, '[^A-Za-z0-9]', '', 'g'));

-- 3. merged depots (before 2: the return depot of a booking may be a merged one)
create or replace function public._depot_now(p_depot uuid) returns uuid language sql stable security definer set search_path to 'public' as $function$
  with recursive d(id, next, n) as (select e.id, e.merged_into, 0 from public.empty_depots e where e.id = p_depot
    union all select e.id, e.merged_into, d.n + 1 from d join public.empty_depots e on e.id = d.next where d.n < 20)
  select id from d order by n desc limit 1
$function$;
create or replace function public.kl_boxes_follow_depot() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  update public.containers set current_depot_id = public._depot_now(new.id), updated_at = now() where current_depot_id = new.id;
  update public.cro_documents c set depot_id = public._depot_now(new.id) where c.depot_id = new.id and c.status = 'Issued' and c.voided_at is null
    and not exists (select 1 from public.cro_documents o where o.booking_id = c.booking_id and o.size_group = c.size_group and o.depot_id = public._depot_now(new.id) and o.status = 'Issued' and o.voided_at is null);
  return null;
end $function$;
revoke all on function public._depot_now(uuid), public.kl_boxes_follow_depot() from public, anon, authenticated;
drop trigger if exists zz_kl_boxes_follow_depot on public.empty_depots;
create trigger zz_kl_boxes_follow_depot after update of merged_into on public.empty_depots for each row when (new.merged_into is not null and new.merged_into is distinct from old.merged_into) execute function public.kl_boxes_follow_depot();
update public.containers c set current_depot_id = public._depot_now(c.current_depot_id) from public.empty_depots d where d.id = c.current_depot_id and d.merged_into is not null;
-- the same for open CROs, the newest one first when two of a booking would come to one depot
update public.cro_documents c set depot_id = m.goes_to
  from (select x.id, public._depot_now(x.depot_id) goes_to, row_number() over (partition by x.booking_id, x.size_group, public._depot_now(x.depot_id) order by x.version desc, x.issued_at desc nulls last, x.id) n
          from public.cro_documents x join public.empty_depots d on d.id = x.depot_id and d.merged_into is not null where x.status = 'Issued' and x.voided_at is null) m
 where c.id = m.id and (c.size_group is null or m.n = 1 and not exists (select 1 from public.cro_documents o where o.booking_id = c.booking_id and o.size_group = c.size_group and o.depot_id = m.goes_to and o.status = 'Issued' and o.voided_at is null));
select pg_temp.swaps(3737, 'public.kl_pickup_box(uuid,text,uuid,timestamptz,text)', 'depot_id = p_depot)', 'depot_id = p_depot or public._depot_now(depot_id) = p_depot)', -- a CRO that stayed at a merged depot
  'coalesce(p_depot, v_cro.depot_id)', 'coalesce(p_depot, public._depot_now(v_cro.depot_id))'); -- and picked up without a depot named: gate out of the depot it was merged into

-- 2. where a container stands after its trip
select pg_temp.swaps(3737, 'public.kl_close_frees_boxes()',
  $o$     where c.id = r.container_id and (c.current_booking_id is null or c.current_booking_id = new.booking_id);
$o$, $n$     where c.id = r.container_id and (c.current_booking_id is null or c.current_booking_id = new.booking_id);
    -- 3737: it stands where it came back (the port by the one name the fleet uses, not the booking's longer one), unless a fleet movement said so already, or it has moved since
    update public.containers c set current_port = coalesce(public._kl_port_key(b.pod), c.current_port), current_depot_id = public._depot_now(b.return_depot_id),
           depot = case when b.return_depot_id is null then null else (select d.name from public.empty_depots d where d.id = public._depot_now(b.return_depot_id)) end
      from public.bookings b
     where b.id = new.booking_id and c.id = r.container_id and (c.current_booking_id is null or c.current_booking_id = new.booking_id) and c.fleet_status in ('available', 'empty_returned')
       and not exists (select 1 from public.booking_containers o where o.container_id = c.id and o.booking_id <> new.booking_id and (o.released_at is null or public.kl_local_date(o.allocated_at) > r.back_on))
       and not exists (select 1 from public.container_events e where e.container_id = c.id and e.cancelled_at is null and (e.booking_id = new.booking_id and e.event = 'gate_in_depot' or public.kl_local_date(e.event_at) > r.back_on));
$n$);

-- 4. the number of a CRO that is issued again
select pg_temp.swaps(3737, 'public.kl_issue_cro(uuid,text,integer,uuid,date,text,integer)',
  $o$  select * into v_old from public.cro_documents$o$,
  $n$  select coalesce(max(z.version), 0) + 1 into v_ver from public.cro_documents z where z.booking_id = b.id and z.size_group = upper(p_size_group); -- 3737: whatever its depot, voided ones too
  select * into v_old from public.cro_documents$n$,
  $o$    v_ver := v_old.version + 1;
$o$, '');

insert into public._functions_before (migration, signature, body) values (3737, '(done)', 'select 1');
notify pgrst, 'reload schema';
