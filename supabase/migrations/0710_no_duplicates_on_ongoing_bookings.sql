-- 0710 (Siddharth 12 Dec): no duplicates across ongoing bookings of the same company. NOT APPLIED until Ameya says yes.
-- "Ongoing" = not deleted, not test, not closed (lc_closed), status not Closed or Cancelled. Compared ignoring case and spaces.
--   1. the same container number on two ongoing bookings is refused
--   2. the same Line booking no. on two ongoing bookings is refused
--   3. the same Agent booking no. on two ongoing bookings is refused
-- A consolidation parent and its child bookings (and children of the same parent) may share, as they do today. Rows that exist today are left alone:
-- the checks run only when a container number / booking number is added or changed, so old data never blocks an unrelated edit.
-- The message names the other booking. Dry run on live (12 Dec): 0 duplicate containers, 0 duplicate line numbers, 0 duplicate agent numbers.

create or replace function public._ongoing(p_id uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.ff_shipments f where f.id = p_id and f.deleted_at is null and not coalesce(f.is_test, false)
                   and not coalesce(f.lc_closed, false) and coalesce(f.workflow_status, '') not in ('Closed', 'Cancelled'))
$$;
revoke all on function public._ongoing(uuid) from public, anon;

create or replace function public.guard_container_dup() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_no text := upper(btrim(coalesce(new.container_no, ''))); me public.ff_shipments%rowtype; other text;
begin
  if v_no = '' then return new; end if;
  if tg_op = 'UPDATE' and upper(btrim(coalesce(old.container_no, ''))) = v_no and old.ff_shipment_id = new.ff_shipment_id then return new; end if;
  select * into me from public.ff_shipments where id = new.ff_shipment_id;
  if me.id is null or not public._ongoing(me.id) then return new; end if;
  select f.ref into other from public.ff_containers c join public.ff_shipments f on f.id = c.ff_shipment_id
   where f.tenant_id = me.tenant_id and f.id <> me.id and upper(btrim(coalesce(c.container_no, ''))) = v_no and public._ongoing(f.id)
     and f.parent_id is distinct from me.id and me.parent_id is distinct from f.id and (f.parent_id is null or f.parent_id is distinct from me.parent_id)
   order by f.ref limit 1;
  if other is not null then
    raise exception 'Container % is already on the ongoing booking %. A container can be on one ongoing booking at a time.', new.container_no, other using errcode = 'unique_violation';
  end if;
  return new;
end $$;
drop trigger if exists guard_container_dup on public.ff_containers;
create trigger guard_container_dup before insert or update of container_no, ff_shipment_id on public.ff_containers for each row execute function public.guard_container_dup();

create or replace function public.guard_booking_no_dup() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare l text := upper(btrim(coalesce(new.line_booking_no, ''))); a text := upper(btrim(coalesce(new.agent_booking_no, ''))); other text;
begin
  if not (not coalesce(new.is_test, false) and new.deleted_at is null and not coalesce(new.lc_closed, false) and coalesce(new.workflow_status, '') not in ('Closed', 'Cancelled')) then return new; end if;
  if l <> '' and (tg_op = 'INSERT' or upper(btrim(coalesce(old.line_booking_no, ''))) is distinct from l) then
    select f.ref into other from public.ff_shipments f
     where f.tenant_id = new.tenant_id and f.id <> new.id and upper(btrim(coalesce(f.line_booking_no, ''))) = l and public._ongoing(f.id)
       and f.parent_id is distinct from new.id and new.parent_id is distinct from f.id and (f.parent_id is null or f.parent_id is distinct from new.parent_id) order by f.ref limit 1;
    if other is not null then raise exception 'Line booking no. % is already on the ongoing booking %.', new.line_booking_no, other using errcode = 'unique_violation'; end if;
  end if;
  if a <> '' and (tg_op = 'INSERT' or upper(btrim(coalesce(old.agent_booking_no, ''))) is distinct from a) then
    select f.ref into other from public.ff_shipments f
     where f.tenant_id = new.tenant_id and f.id <> new.id and upper(btrim(coalesce(f.agent_booking_no, ''))) = a and public._ongoing(f.id)
       and f.parent_id is distinct from new.id and new.parent_id is distinct from f.id and (f.parent_id is null or f.parent_id is distinct from new.parent_id) order by f.ref limit 1;
    if other is not null then raise exception 'Agent booking no. % is already on the ongoing booking %.', new.agent_booking_no, other using errcode = 'unique_violation'; end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_booking_no_dup on public.ff_shipments;
create trigger guard_booking_no_dup before insert or update of line_booking_no, agent_booking_no on public.ff_shipments for each row execute function public.guard_booking_no_dup();
