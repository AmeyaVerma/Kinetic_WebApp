-- 1006  Kinetic Line: BL release gate, DO desk (K06, K14, K15). No pack file for this phase; built on main's own parts:
--   * The release rule of main (0147): documents and the DO go out once every ERP Tax Invoice is paid, or an Admin
--     overrides it with a reason (release_overrides, override_release, release_blocked_reason). Reused as is.
--   * Staff ask an Admin to release before payment with a reason: approvals type 'do_release' (already in main's list),
--     entity = the booking. On approval the override row is written with the decider's name. No amount in the request.
--   * A Kinetic House BL can be marked Released only when the gate is open (Original BLs stay locked until paid).
--   * DO desk: delivery orders for import NVOCC bookings, numbered <booking>-D01, -D02 on re-issue. The DO prints from
--     the booking's Documents tab (main's document engine), so issuing also fills bookings.do_number / do_to / do_valid_upto.
--   * Release checks: invoice paid (or approved release), HBL released, seaway or surrendered, the line's DO received.
--     Customs out of charge is shown but not needed to issue (mockup K15).
-- Kinetic only (kl_tenant). RKS and Fedrex keep their own release flow (RKS's do_release rows have no booking_id).
-- DRAFT for Siddharth. Not run on Supabase. Needs 1000, 1001, 1004, 1005.

-- ---------------------------------------------------------------------------
-- 1. The gate, and asking an Admin to open it
-- ---------------------------------------------------------------------------
create or replace function public.kl_release_problem(p_booking uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare b record;
begin
  select x.id, x.tenant_id into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.can_read_nvocc() then return 'Booking not found.'; end if;
  return public.release_blocked_reason(p_booking, null);
end $$;
revoke all on function public.kl_release_problem(uuid) from public, anon;
grant execute on function public.kl_release_problem(uuid) to authenticated;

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
revoke all on function public.kl_request_release(uuid, text) from public, anon;
grant execute on function public.kl_request_release(uuid, text) to authenticated;

create or replace function public.kl_apply_release_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.entity_type = 'do_release' and new.booking_id is not null and new.status = 'Approved'
     and old.status is distinct from 'Approved' and public.kl_tenant(new.tenant_id) then
    insert into public.release_overrides (tenant_id, booking_id, reason, approved_by)
    values (new.tenant_id, new.booking_id, coalesce(new.payload ->> 'reason', new.summary), coalesce(new.decided_by, 'Admin'));
  end if;
  return new;
end $$;
drop trigger if exists kl_apply_release_approval on public.approvals;
create trigger kl_apply_release_approval after update of status on public.approvals for each row execute function public.kl_apply_release_approval();
revoke all on function public.kl_apply_release_approval() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. BL release: a Kinetic House BL goes to Released only through the gate
-- ---------------------------------------------------------------------------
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
drop trigger if exists kl_guard_bl_release on public.bls;
create trigger kl_guard_bl_release before update of status on public.bls for each row execute function public.kl_guard_bl_release();
revoke all on function public.kl_guard_bl_release() from public, anon, authenticated;

create or replace function public.kl_release_bl(p_bl uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  if not (public.is_admin() or public.can_write_documents() or public.can('kl.do_desk.use')) then
    raise exception 'You do not have access to release a BL.' using errcode = '42501';
  end if;
  select l.id, l.tenant_id, l.status into r from public.bls l where l.id = p_bl;
  if not found or r.tenant_id <> public.auth_tenant_id() or not public.kl_tenant(r.tenant_id) then raise exception 'BL not found.'; end if;
  update public.bls set status = 'Released', lifecycle = 'Released' where id = p_bl;
end $$;
revoke all on function public.kl_release_bl(uuid) from public, anon;
grant execute on function public.kl_release_bl(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. DO desk
-- ---------------------------------------------------------------------------
create table if not exists public.kl_do_checks (
  booking_id          uuid primary key references public.bookings(id) on delete cascade,
  tenant_id           uuid not null default public.auth_tenant_id(),
  hbl_surrendered_at  timestamptz,       -- an origin-issued HBL surrendered to Kinetic, or seaway confirmed
  line_do_received_at timestamptz,
  ooc_at              timestamptz,       -- customs out of charge
  updated_by          text,
  updated_at          timestamptz not null default now()
);

create table if not exists public.kl_delivery_orders (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.auth_tenant_id(),
  booking_id    uuid not null references public.bookings(id) on delete cascade,
  do_no         text not null,
  version       integer not null default 1,
  to_terminal   text,
  deliver_to    text not null,
  valid_till    date not null,
  empty_depot_id uuid references public.empty_depots(id),
  boxes         text[] not null default '{}',
  issued_at     timestamptz not null default now(),
  issued_by     text,
  released_by_override boolean not null default false,
  voided_at     timestamptz,
  void_reason   text
);
create unique index if not exists kl_delivery_orders_no on public.kl_delivery_orders (tenant_id, do_no);
create unique index if not exists kl_delivery_orders_live on public.kl_delivery_orders (booking_id) where voided_at is null;

-- What still stops the DO (null = it can be issued). Same gate as the BL release.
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
revoke all on function public.kl_do_problem(uuid) from public, anon;
grant execute on function public.kl_do_problem(uuid) to authenticated;

create or replace function public.kl_set_do_check(p_booking uuid, p_check text, p_done boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b record; v_me text;
begin
  if not (public.is_admin() or public.can('kl.do_desk.use')) then raise exception 'You do not have access to the DO desk.' using errcode = '42501'; end if;
  if p_check not in ('hbl_surrendered', 'line_do_received', 'ooc') then raise exception 'Unknown check %.', p_check; end if;
  select x.id, x.tenant_id, x.module into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then raise exception 'Booking not found.'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.kl_do_checks (booking_id, tenant_id, updated_by) values (p_booking, b.tenant_id, v_me) on conflict (booking_id) do nothing;
  update public.kl_do_checks set
    hbl_surrendered_at  = case when p_check = 'hbl_surrendered'  then case when p_done then coalesce(hbl_surrendered_at, now()) end else hbl_surrendered_at end,
    line_do_received_at = case when p_check = 'line_do_received' then case when p_done then coalesce(line_do_received_at, now()) end else line_do_received_at end,
    ooc_at              = case when p_check = 'ooc'              then case when p_done then coalesce(ooc_at, now()) end else ooc_at end,
    updated_by = v_me, updated_at = now()
  where booking_id = p_booking;
end $$;
revoke all on function public.kl_set_do_check(uuid, text, boolean) from public, anon;
grant execute on function public.kl_set_do_check(uuid, text, boolean) to authenticated;

create or replace function public.kl_issue_do(p_booking uuid, p_deliver_to text, p_valid_till date, p_to_terminal text default null, p_empty_depot uuid default null)
returns text language plpgsql security definer set search_path to 'public' as $$
declare b record; v text; v_ver int; v_no text; v_me text; v_boxes text[];
begin
  if not (public.is_admin() or public.can('kl.do_desk.use')) then raise exception 'You do not have access to the DO desk.' using errcode = '42501'; end if;
  if coalesce(trim(p_deliver_to), '') = '' then raise exception 'Say who the boxes are delivered to.'; end if;
  if p_valid_till is null or p_valid_till < public.kl_local_date(now()) then raise exception 'Give a valid-till date from today on.'; end if;
  v := public.kl_do_problem(p_booking);
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  select x.id, x.tenant_id, x.booking_ref, x.return_depot_id into b from public.bookings x where x.id = p_booking;
  select coalesce(max(version), 0) + 1 into v_ver from public.kl_delivery_orders where booking_id = p_booking;
  update public.kl_delivery_orders set voided_at = now(), void_reason = 'Re-issued as version ' || v_ver where booking_id = p_booking and voided_at is null;
  v_no := b.booking_ref || '-D' || lpad(v_ver::text, 2, '0');
  select array_agg(c.container_no order by c.container_no) into v_boxes
    from public.booking_containers bc join public.containers c on c.id = bc.container_id
   where bc.booking_id = p_booking and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated');
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.kl_delivery_orders (tenant_id, booking_id, do_no, version, to_terminal, deliver_to, valid_till, empty_depot_id, boxes, issued_by, released_by_override)
  values (b.tenant_id, p_booking, v_no, v_ver, nullif(trim(p_to_terminal), ''), trim(p_deliver_to), p_valid_till, coalesce(p_empty_depot, b.return_depot_id),
          coalesce(v_boxes, '{}'), v_me,
          exists (select 1 from public.release_overrides o where o.booking_id = p_booking));
  -- The DO prints from the booking's Documents tab, which reads these fields
  update public.bookings set do_number = v_no, do_to = trim(p_deliver_to), do_valid_upto = p_valid_till where id = p_booking;
  return v_no;
end $$;
revoke all on function public.kl_issue_do(uuid, text, date, text, uuid) from public, anon;
grant execute on function public.kl_issue_do(uuid, text, date, text, uuid) to authenticated;

create or replace function public.kl_void_do(p_do uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  if not public.is_admin() then raise exception 'Only an Admin can cancel a delivery order.' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason.'; end if;
  select * into r from public.kl_delivery_orders where id = p_do and tenant_id = public.auth_tenant_id();
  if not found or r.voided_at is not null then raise exception 'Delivery order not found.'; end if;
  update public.kl_delivery_orders set voided_at = now(), void_reason = trim(p_reason) where id = p_do;
  update public.bookings set do_number = null, do_valid_upto = null where id = r.booking_id and do_number = r.do_no;
end $$;
revoke all on function public.kl_void_do(uuid, text) from public, anon;
grant execute on function public.kl_void_do(uuid, text) to authenticated;

-- K15 list: every import NVOCC booking that is not closed or cancelled. The unpaid amount only for kl_sees_amounts().
create or replace function public.kl_do_board()
returns table (booking_id uuid, booking_ref text, hbl_no text, consignee text, vessel text, eta timestamptz, arrived_at date,
               invoice_state text, unpaid_total numeric, unpaid_currency text, free_till date, over_days integer,
               do_id uuid, do_no text, do_issued_at timestamptz, do_valid_till date, deliver_to text,
               hbl_ok boolean, line_do_received boolean, ooc boolean, override_release boolean, release_pending boolean,
               problem text, state text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_amounts boolean := public.kl_sees_amounts(); r record; k record; v_unpaid int; v_tax int; v_pf int;
begin
  if not (public.kl_on() and public.can_read_nvocc() and (public.is_admin() or public.can('kl.do_desk.use'))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  for r in
    select b.id, b.booking_ref, b.hbl_no, b.consignee, b.vessel_name, b.voyage_no, b.eta from public.bookings b
     where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' and b.direction = 'Import'
       and coalesce(b.cancelled, false) = false and coalesce(b.voided, false) = false
  loop
    booking_id := r.id; booking_ref := r.booking_ref; consignee := r.consignee; eta := r.eta;
    vessel := nullif(trim(coalesce(r.vessel_name, '') || ' ' || coalesce(r.voyage_no, '')), '');
    hbl_no := coalesce((select l.bl_number from public.bls l where l.booking_id = r.id and l.role = 'House' and l.status <> 'Cancelled' order by l.created_at desc limit 1), r.hbl_no);
    select public.kl_local_date(min(e.event_at)) into arrived_at from public.container_events e
     where e.booking_id = r.id and e.event = 'discharge' and e.cancelled_at is null;
    select count(*) into v_unpaid from public.unpaid_release_invoices(r.id, null);
    select count(*) filter (where i.doc_kind = 'Tax Invoice'), count(*) filter (where i.doc_kind = 'Proforma') into v_tax, v_pf
      from public.invoices i where i.booking_id = r.id and i.type = 'AR' and coalesce(i.status, '') <> 'Cancelled';
    invoice_state := case when v_unpaid > 0 then 'Unpaid' when v_tax > 0 then 'Paid' when v_pf > 0 then 'Proforma' else 'No invoice' end;
    if v_amounts and v_unpaid > 0 then
      select sum(u.total), min(u.currency) into unpaid_total, unpaid_currency from public.unpaid_release_invoices(r.id, null) u;
    else unpaid_total := null; unpaid_currency := null; end if;
    free_till := null; over_days := 0;
    for k in select * from public.kl_box_clock(r.id) loop
      if k.first_charge_date is not null then free_till := least(coalesce(free_till, k.first_charge_date - 1), k.first_charge_date - 1); end if;
      over_days := greatest(over_days, coalesce(k.chargeable_days, 0));
    end loop;
    select d.id, d.do_no, d.issued_at, d.valid_till, d.deliver_to into do_id, do_no, do_issued_at, do_valid_till, deliver_to
      from public.kl_delivery_orders d where d.booking_id = r.id and d.voided_at is null;
    if not found then do_id := null; do_no := null; do_issued_at := null; do_valid_till := null; deliver_to := null; end if;
    hbl_ok := exists (select 1 from public.kl_do_checks c where c.booking_id = r.id and c.hbl_surrendered_at is not null)
           or exists (select 1 from public.bls l where l.booking_id = r.id and l.role = 'House' and l.status <> 'Cancelled'
                        and (l.status = 'Released' or l.bl_type in ('Seaway', 'Surrender', 'RFS')));
    line_do_received := exists (select 1 from public.kl_do_checks c where c.booking_id = r.id and c.line_do_received_at is not null);
    ooc := exists (select 1 from public.kl_do_checks c where c.booking_id = r.id and c.ooc_at is not null);
    override_release := exists (select 1 from public.release_overrides o where o.booking_id = r.id);
    release_pending := exists (select 1 from public.approvals a where a.entity_type = 'do_release' and a.booking_id = r.id and a.status = 'Pending');
    problem := public.kl_do_problem(r.id);
    state := case when do_id is not null then 'Issued'
                  when arrived_at is null and (r.eta is null or r.eta > now()) then 'Arriving'
                  when problem is null then 'Ready to issue'
                  when invoice_state in ('Unpaid', 'Proforma', 'No invoice') and not override_release then 'Waiting payment'
                  else 'Waiting documents' end;
    return next;
  end loop;
end $$;
revoke all on function public.kl_do_board() from public, anon;
grant execute on function public.kl_do_board() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. RLS: read with the booking; writes only through the functions above
-- ---------------------------------------------------------------------------
alter table public.kl_do_checks enable row level security;
alter table public.kl_delivery_orders enable row level security;
drop policy if exists "kl do checks read" on public.kl_do_checks;
create policy "kl do checks read" on public.kl_do_checks for select using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_nvocc()));
drop policy if exists "kl delivery orders read" on public.kl_delivery_orders;
create policy "kl delivery orders read" on public.kl_delivery_orders for select
  using ((tenant_id = (select public.auth_tenant_id()) and (select public.can_read_nvocc())) or public.portal_can_see_booking(booking_id));
grant select on public.kl_do_checks, public.kl_delivery_orders to authenticated;
revoke insert, update, delete on public.kl_do_checks, public.kl_delivery_orders from anon, authenticated;
