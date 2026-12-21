-- Undo 2460: back to the live definitions of 21 Dec 2026 (read from the database before 2460 was written).
-- The surrender steps recorded in kl_bl_surrenders are lost with the table; copy them out first if they matter.

drop trigger if exists kl_guard_bl_paid on public.bls;
drop function if exists public.kl_guard_bl_paid();
drop function if exists public.kl_surrender_board();
drop function if exists public.kl_set_surrender_step(uuid, text, boolean, text);
drop table if exists public.kl_bl_surrenders;

-- bl_sign_problem: the signing panel and sign-document fall back to release_blocked_reason when it is missing
drop function if exists public.bl_sign_problem(uuid, text);

create or replace function public.kl_guard_bl_release() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if new.status = 'Released' and old.status is distinct from 'Released' and new.role = 'House' and public.kl_tenant(new.tenant_id) then
    if old.status <> 'Issued' then raise exception 'Issue the BL before releasing it.' using errcode = 'restrict_violation'; end if;
    v := public.release_blocked_reason(new.booking_id, null);
    if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  end if;
  return new;
end $$;

create or replace function public.kl_release_problem(p_booking uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare b record;
begin
  select x.id, x.tenant_id into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.can_read_nvocc() then return 'Booking not found.'; end if;
  return public.release_blocked_reason(p_booking, null);
end $$;

create or replace function public.kl_request_release(p_booking uuid, p_reason text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare b record; v_id uuid; v_me text;
begin
  if not (public.is_admin() or public.can('kl.do_desk.use') or public.can_write_documents()) then
    raise exception 'You do not have access to ask for a release. Ask an Admin to tick DO desk.' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for releasing before payment.'; end if;
  select x.id, x.tenant_id, x.booking_ref, x.module into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then
    raise exception 'Booking not found.';
  end if;
  if public.release_blocked_reason(p_booking, null) is null then raise exception 'Nothing is holding the release of %.', b.booking_ref; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'do_release' and a.booking_id = p_booking and a.status = 'Pending') then
    raise exception 'A release request for % is already waiting for an Admin.', b.booking_ref;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (b.tenant_id, 'do_release', p_booking::text, p_booking, b.booking_ref,
          'Release BL and DO before payment on ' || b.booking_ref || ': ' || trim(p_reason), coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('reason', trim(p_reason), 'what', 'BL and DO'))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.kl_do_problem(p_booking uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare b record; c record; v text;
begin
  select x.id, x.tenant_id, x.module, x.direction, x.cancelled, x.voided into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then return 'Booking not found.'; end if;
  if b.direction <> 'Import' then return 'A delivery order is for import bookings.'; end if;
  if coalesce(b.cancelled, false) or coalesce(b.voided, false) then return 'The booking is cancelled.'; end if;
  v := public.release_blocked_reason(p_booking, null);
  if v is not null then return v; end if;
  select * into c from public.kl_do_checks where booking_id = p_booking;
  if not (c.hbl_surrendered_at is not null or exists (select 1 from public.bls l where l.booking_id = p_booking and l.role = 'House'
            and l.status <> 'Cancelled' and (l.status = 'Released' or l.bl_type in ('Seaway', 'Surrender', 'RFS')))) then
    return 'The HBL is not released, surrendered or seaway yet.';
  end if;
  if c.line_do_received_at is null then return 'The line''s DO has not been received yet.'; end if;
  return null;
end $$;

drop function if exists public.kl_bl_release_problem(uuid);
