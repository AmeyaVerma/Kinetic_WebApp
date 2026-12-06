-- 0219: F3c Container info (brief RKS_F3_BOOKING_CHANGES, K3, K6). NOT APPLIED: waits for Ameya's yes.
--  * ff_containers gets custom_seal_no and empty_yard_name; the booking's old "Container yard" value is carried into every container that has none (nothing is lost).
--  * One number cannot appear twice on a booking, or on two open bookings.
--  * "Number of containers" is the limit: a 6th container is refused when 5 is typed, and the number cannot go below the containers already added.
--  * A dated Delivery or Empty return on every container ticks the matching lifecycle step (a date earlier than the previous step carries a note, which tick_ff_step requires).
alter table public.ff_containers add column if not exists custom_seal_no text, add column if not exists empty_yard_name text;

update public.ff_containers c set empty_yard_name = s.empty_container_yard_origin
  from public.ff_shipments s where s.id = c.ff_shipment_id and coalesce(c.empty_yard_name, '') = '' and coalesce(s.empty_container_yard_origin, '') <> '';
update public.ff_containers c set custom_seal_no = s.custom_seal_no
  from public.ff_shipments s where s.id = c.ff_shipment_id and coalesce(c.custom_seal_no, '') = '' and coalesce(s.custom_seal_no, '') <> '';

create or replace function public.guard_ff_container() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_lim int; v_n int; v_other text;
begin
  if tg_op = 'INSERT' then
    select nullif(regexp_replace(coalesce(number_of_containers, ''), '[^0-9]', '', 'g'), '')::int into v_lim from public.ff_shipments where id = new.ff_shipment_id;
    select count(*) into v_n from public.ff_containers where ff_shipment_id = new.ff_shipment_id;
    if v_lim is not null and v_n >= v_lim then raise exception 'This booking has % container(s) and % already added. Raise the number to add another.', v_lim, v_n using errcode = 'restrict_violation'; end if;
  end if;
  if exists (select 1 from public.ff_containers c where c.ff_shipment_id = new.ff_shipment_id and c.container_no = new.container_no and c.id <> new.id) then
    raise exception '% is already on this booking.', new.container_no using errcode = 'restrict_violation';
  end if;
  select s.ref into v_other from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id
   where c.container_no = new.container_no and c.ff_shipment_id <> new.ff_shipment_id and s.deleted_at is null and coalesce(s.lc_closed, false) = false
     and coalesce(s.workflow_status, '') <> 'Cancelled' and s.tenant_id = (select tenant_id from public.ff_shipments where id = new.ff_shipment_id) limit 1;
  if v_other is not null and public.is_rks_tenant((select tenant_id from public.ff_shipments where id = new.ff_shipment_id)) then
    raise exception '% is already on the open booking %.', new.container_no, v_other using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_ff_container on public.ff_containers;
create trigger aa_guard_ff_container before insert or update of container_no on public.ff_containers for each row execute function public.guard_ff_container();

create or replace function public.guard_container_count() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_n int; v_new int;
begin
  if new.number_of_containers is distinct from old.number_of_containers then
    v_new := nullif(regexp_replace(coalesce(new.number_of_containers, ''), '[^0-9]', '', 'g'), '')::int;
    select count(*) into v_n from public.ff_containers where ff_shipment_id = new.id;
    if v_new is not null and v_new < v_n then raise exception '% containers are already added. Remove % first, then lower the number.', v_n, v_n - v_new using errcode = 'restrict_violation'; end if;
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_container_count on public.ff_shipments;
create trigger aa_guard_container_count before update of number_of_containers on public.ff_shipments for each row execute function public.guard_container_count();

-- dated activity -> lifecycle step (only when every listed container has the date)
create or replace function public.tick_from_container_dates() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_pat text; v_step uuid; v_total int; v_done int; v_date date;
begin
  if new.skipped or new.done_on is null or auth.uid() is null then return new; end if;
  v_pat := case new.step_key when 'empty_return' then 'Empty return%' when 'delivery' then 'Delivered%' else null end;
  if v_pat is null then return new; end if;
  select count(*) into v_total from public.ff_containers where ff_shipment_id = new.ff_shipment_id;
  select count(*), max(done_on) into v_done, v_date from public.ff_container_activity_marks where ff_shipment_id = new.ff_shipment_id and step_key = new.step_key and not skipped and done_on is not null;
  if v_total = 0 or v_done < v_total then return new; end if;
  select x.id into v_step from public.ff_steps_for(new.ff_shipment_id) x where x.name ilike v_pat limit 1;
  if v_step is null then return new; end if;
  if exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = new.ff_shipment_id and t.step_id = v_step and t.unticked_at is null) then return new; end if;
  begin
    perform public.tick_ff_step(new.ff_shipment_id, v_step, v_date, 'Set from the container dates');
  exception when others then null;  -- a gate refused it (order, held, closing step): the marks stay, the step is ticked by hand
  end;
  return new;
end $$;
drop trigger if exists aa_tick_from_container_dates on public.ff_container_activity_marks;
create trigger aa_tick_from_container_dates after insert or update on public.ff_container_activity_marks for each row execute function public.tick_from_container_dates();
