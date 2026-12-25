-- 1710 (Kinetic only, 19 Dec 2026, change 7 "Roll-over"; NOT applied): roll-overs on Kinetic NVOCC bookings (public.bookings).
--
-- Siddharth's decision (19 Dec, "Go with this"): a Roll over button at POL loading and at transhipment. Fields: where (POL or the
-- transhipment port), old vessel/voyage, new vessel/voyage/ETA, reason group Customer (cargo or docs late, customs hold) or
-- Line/Agent (space, overbooking, port omission, no equipment) and a comment. The booking switches to the new vessel and ETA, the
-- lifecycle shows a marker, several roll-overs are kept, and a report by agent, line, port, reason and days added.
--
-- RKS keeps its freight roll-overs with ff_shipments (built by the RKS side); an NVOCC booking is a row of public.bookings, so it
-- gets its own table here, the same way kl_step_plans (1430) sits beside ff_step_dates.
--
-- 1) kl_rollovers: one row per roll-over, with a copy of the line and agent at the time, so the report does not change if the
--    booking is edited later.
-- 2) kl_roll_over(...): saves the row and moves the booking to the new vessel in one step (security invoker: the caller's own
--    rights on bookings and kl_rollovers apply). The rolled vessel leg gets the new vessel, voyage and ETD; the booking's ETA and
--    the last leg's ETA at destination become the new ETA POD; a roll-over at POL also changes the booking's own vessel, voyage
--    and ETD.
--
-- RKS and Fedrex are not changed: nothing here reads or writes ff_shipments, and only NVOCC bookings of the caller's own
-- company can be rolled.
-- Undo: 1710_undo.sql. Proof: 1710_proof.sql.
begin;

create table if not exists public.kl_rollovers (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null default public.auth_tenant_id() references public.tenants(id),
  booking_id      uuid not null references public.bookings(id) on delete cascade,
  leg_index       int  not null default 0 check (leg_index >= 0),
  at_kind         text not null check (at_kind in ('POL', 'Transhipment')),
  at_port         text,
  old_vessel      text,
  old_voyage      text,
  old_etd         date,
  old_eta         date,
  new_vessel      text not null,
  new_voyage      text,
  new_vessel_id   text,
  new_etd         date,
  new_eta         date,
  reason_group    text not null check (reason_group in ('Customer', 'Line/Agent')),
  reason          text not null,
  comment         text,
  days_added      int,
  direction       text,
  shipping_line   text,
  agent_id        text,
  rolled_on       date not null default (now() at time zone 'Asia/Kolkata')::date,
  created_by      uuid default auth.uid(),
  created_by_name text,
  created_at      timestamptz not null default now()
);
create index if not exists kl_rollovers_booking_idx on public.kl_rollovers (booking_id, created_at);
create index if not exists kl_rollovers_tenant_idx on public.kl_rollovers (tenant_id, rolled_on);
alter table public.kl_rollovers enable row level security;

drop policy if exists "kl rollovers read" on public.kl_rollovers;
create policy "kl rollovers read" on public.kl_rollovers for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and public.can_read_nvocc());

drop policy if exists "kl rollovers write" on public.kl_rollovers;
create policy "kl rollovers write" on public.kl_rollovers for insert to authenticated
  with check (tenant_id = (select public.auth_tenant_id()) and public.can_write_nvocc()
              and exists (select 1 from public.bookings b where b.id = booking_id and b.tenant_id = (select public.auth_tenant_id())));

-- A roll-over is a record: an Admin may correct or remove a wrong one; nobody else changes it after saving.
drop policy if exists "kl rollovers admin fix" on public.kl_rollovers;
create policy "kl rollovers admin fix" on public.kl_rollovers for update to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin')
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
drop policy if exists "kl rollovers admin delete" on public.kl_rollovers;
create policy "kl rollovers admin delete" on public.kl_rollovers for delete to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');

drop trigger if exists kl_rollovers_audit on public.kl_rollovers;
create trigger kl_rollovers_audit after insert or update or delete on public.kl_rollovers
  for each row execute function public.audit_row_change();

-- A picked day saved as noon IST, the way the booking page saves dates, so it never moves a day in any time zone.
create or replace function public._kl_noon_ist(d date) returns timestamptz
language sql immutable set search_path to 'public' as $$ select case when d is null then null else (d::text || ' 12:00:00+05:30')::timestamptz end $$;

create or replace function public.kl_roll_over(
  p_booking uuid, p_leg_index int, p_at_kind text, p_at_port text,
  p_new_vessel text, p_new_voyage text, p_new_vessel_id text, p_new_etd date, p_new_eta date,
  p_reason_group text, p_reason text, p_comment text, p_by_name text
) returns uuid
language plpgsql security invoker set search_path to 'public' as $$
declare
  b      public.bookings%rowtype;
  legs   jsonb;
  n      int;
  leg    jsonb;
  old_v  text; old_voy text; old_etd date; old_eta date;
  rid    uuid;
begin
  if coalesce(trim(p_new_vessel), '') = '' then raise exception 'Pick the new vessel'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Pick a reason'; end if;
  if p_reason_group not in ('Customer', 'Line/Agent') then raise exception 'Reason must be Customer or Line/Agent'; end if;
  if p_at_kind not in ('POL', 'Transhipment') then raise exception 'Where must be POL or Transhipment'; end if;

  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'Booking not found'; end if;
  if coalesce(b.cancelled, false) then raise exception 'This booking is cancelled'; end if;

  legs := case when jsonb_typeof(b.vessel_legs) = 'array' then b.vessel_legs else '[]'::jsonb end;
  n := jsonb_array_length(legs);
  if n = 0 then
    -- an older booking without legs: its one vessel is leg 0
    legs := jsonb_build_array(jsonb_build_object('id', 'leg-' || substr(md5(p_booking::text), 1, 8), 'vesselId', b.vessel_id,
      'vesselName', coalesce(b.vessel_name, ''), 'voyageNo', coalesce(b.voyage_no, ''),
      'etdOrigin', (b.etd at time zone 'Asia/Kolkata')::date, 'etaDestination', (b.eta at time zone 'Asia/Kolkata')::date,
      'etaOrigin', null, 'portId', null, 'terminal', b.terminal, 'plannedGateOpen', null, 'plannedGateClose', null,
      'plannedSiCutoff', null, 'plannedVgmCutoff', null, 'plannedCyCutoff', null));
    n := 1;
  end if;
  if p_leg_index < 0 or p_leg_index >= n then raise exception 'No vessel leg %', p_leg_index + 1; end if;

  leg     := legs -> p_leg_index;
  old_v   := nullif(leg ->> 'vesselName', '');
  old_voy := nullif(leg ->> 'voyageNo', '');
  old_etd := nullif(left(leg ->> 'etdOrigin', 10), '')::date;
  old_eta := coalesce((b.eta at time zone 'Asia/Kolkata')::date, nullif(left(legs -> (n - 1) ->> 'etaDestination', 10), '')::date);

  insert into public.kl_rollovers (booking_id, leg_index, at_kind, at_port, old_vessel, old_voyage, old_etd, old_eta,
    new_vessel, new_voyage, new_vessel_id, new_etd, new_eta, reason_group, reason, comment, days_added,
    direction, shipping_line, agent_id, created_by_name)
  values (p_booking, p_leg_index, p_at_kind, nullif(trim(p_at_port), ''), old_v, old_voy, old_etd, old_eta,
    trim(p_new_vessel), nullif(trim(p_new_voyage), ''), p_new_vessel_id, p_new_etd, p_new_eta, p_reason_group, trim(p_reason),
    nullif(trim(p_comment), ''), case when p_new_eta is not null and old_eta is not null then p_new_eta - old_eta end,
    b.direction, b.shipping_line,
    -- the overseas agent: the origin agent loads an import, the destination agent receives an export
    case when b.direction = 'Import' then nullif(b.origin_agent_id, '') else coalesce(b.pod_agent_id::text, nullif(b.destination_agent_id, '')) end,
    nullif(trim(p_by_name), ''))
  returning id into rid;

  leg := leg || jsonb_build_object('vesselName', trim(p_new_vessel), 'voyageNo', coalesce(trim(p_new_voyage), ''),
                                   'vesselId', p_new_vessel_id)
             || case when p_new_etd is not null then jsonb_build_object('etdOrigin', p_new_etd::text) else '{}'::jsonb end;
  legs := jsonb_set(legs, array[p_leg_index::text], leg);
  if p_new_eta is not null then
    legs := jsonb_set(legs, array[(n - 1)::text, 'etaDestination'], to_jsonb(p_new_eta::text));
  end if;

  update public.bookings set
    vessel_legs = legs,
    eta         = coalesce(public._kl_noon_ist(p_new_eta), eta),
    vessel_name = case when p_leg_index = 0 then trim(p_new_vessel) else vessel_name end,
    voyage_no   = case when p_leg_index = 0 then nullif(trim(p_new_voyage), '') else voyage_no end,
    vessel_id   = case when p_leg_index = 0 then p_new_vessel_id else vessel_id end,
    etd         = case when p_leg_index = 0 then coalesce(public._kl_noon_ist(p_new_etd), etd) else etd end
  where id = p_booking;

  return rid;
end $$;
revoke all on function public.kl_roll_over(uuid, int, text, text, text, text, text, date, date, text, text, text, text) from public, anon;
grant execute on function public.kl_roll_over(uuid, int, text, text, text, text, text, date, date, text, text, text, text) to authenticated;

commit;
