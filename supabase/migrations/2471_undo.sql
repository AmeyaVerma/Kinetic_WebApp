-- Undo 2471: triggers off, kl_legacy_status and guard_booking_container_numbers back to their 21 Dec text.
begin;
drop trigger if exists ab_kl_container_pairs on public.containers;
drop trigger if exists zz_kl_booking_box_to_list on public.booking_containers;
drop trigger if exists zz_kl_booking_list_to_boxes on public.bookings;
drop function if exists public.kl_container_pairs();
drop function if exists public.kl_booking_box_to_list();
drop function if exists public.kl_booking_list_to_boxes();
drop function if exists public.kl_fleet_from_legacy(text, text);
create or replace function public.kl_legacy_status(p_fleet text, p_old text)
returns text language sql immutable as $$
  select case p_fleet
    when 'available' then 'AVAILABLE'
    when 'empty_out' then 'Pickup by Shipper'
    when 'full_in' then 'Gate In Full'
    when 'on_vessel' then 'Loaded Full'
    when 'empty_returned' then 'Gate In Empty'
    when 'damaged' then 'UNDER REPAIRE'
    else p_old end $$;
create or replace function public.guard_booking_container_numbers()
returns trigger language plpgsql set search_path to 'public' as $$
declare
  v_new text[]; v_old text[]; n text; v_problem text; v_status text; v_other text;
begin
  v_new := public.numbers_in_details(new.container_details);
  v_old := case when tg_op = 'UPDATE' then public.numbers_in_details(old.container_details) else '{}'::text[] end;
  foreach n in array v_new loop
    continue when n = any (v_old);
    v_problem := public.iso6346_problem(n);
    if v_problem is not null then
      raise exception 'Container % : %', n, v_problem using errcode = 'check_violation';
    end if;
    select c.status into v_status from public.containers c where c.tenant_id = new.tenant_id and upper(c.container_no) = n limit 1;
    if not found then
      raise exception 'Container % is not in the fleet. Add it to the fleet first.', n using errcode = 'check_violation';
    end if;
    if upper(coalesce(v_status, '')) not in ('AVAILABLE', 'GATE IN EMPTY') then
      raise exception 'Container % is not available (status: %).', n, coalesce(v_status, 'unknown') using errcode = 'check_violation';
    end if;
    select b.booking_ref into v_other from public.bookings b
     where b.tenant_id = new.tenant_id and b.id <> new.id
       and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
       and n = any (public.numbers_in_details(b.container_details))
       and not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null)
     limit 1;
    if v_other is not null then
      raise exception 'Container % is already on booking %.', n, v_other using errcode = 'check_violation';
    end if;
  end loop;
  return new;
end $$;
commit;
