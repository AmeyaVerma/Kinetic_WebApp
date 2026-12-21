-- 2470 (Siddharth, 21 Dec 2026, his words): "Make sure everything in the ERP, all three ERPs are in sync... if there are same things on two
-- different parts of the ERP, they should be in sync for sure." His example: a vessel or voyage edited in a booking updates the master and
-- every other booking on it, as RKS already does.
--
-- Before: a Kinetic NVOCC booking (public.bookings) copied vessel, voyage, ETD and ETA as text once and kept no link to the voyage master.
--   On 21 Dec, 31 of 60 bookings used a voyage that is not in the master, and all 62 had a blank ETD and ETA. A date changed on the
--   vessel page reached RKS and Kinetic freight jobs (ff_shipments, trigger voyage_dates_to_bookings) but never an NVOCC booking.
-- After, the same rule as RKS, both ways:
--   1) bookings.voyage_id links a booking to its voyage in the master (vessel_voyages).
--   2) Saving a booking with a vessel and voyage links it to that voyage, adding the vessel and the voyage to the master when they are
--      not there yet ("add to master from the field"). Picking or changing the voyage fills vessel, voyage number, ETD (= POL ETD) and
--      ETA (= POD ETA) from the master; a blank date in the master takes the booking's date.
--   3) Changing ETD or ETA on a booking changes them on the voyage, so the master and every open booking and freight job on that voyage
--      show the new date. Changing them on the voyage does the same from the other side.
--   4) A vessel renamed in the master shows its new name on every open NVOCC booking and freight job on it.
-- Open = not cancelled and not voided (NVOCC); RKS keeps its own rule for freight jobs (closed and cancelled keep their dates).
-- Dates: the app stores a picked day as midnight UTC in the timestamp columns, so day <-> timestamp converts in UTC here too.
-- Schema and triggers only. Existing bookings are linked by 2479_sync_backfill.sql, which is run separately. Undo: 2470_undo.sql.
begin;

alter table public.bookings add column if not exists voyage_id uuid references public.vessel_voyages(id) on delete set null;
create index if not exists bookings_voyage_id_idx on public.bookings (voyage_id) where voyage_id is not null;

-- Find the voyage for a vessel and voyage number in one company's master, adding the vessel and the voyage when missing.
-- Runs as the database (security definer) with the master approval route switched off for this one insert, so a staff save never
-- fails or waits on an approval just because the booking named a new vessel.
create or replace function public.kl_voyage_for(p_tenant uuid, p_vessel_id text, p_vessel_name text, p_voyage text,
                                                p_etd date, p_eta date, p_pol text, p_pod text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v_vessel uuid; v_voy uuid;
  v_name text := nullif(upper(btrim(coalesce(p_vessel_name, ''))), '');
  v_vno  text := nullif(upper(btrim(coalesce(p_voyage, ''))), '');
  v_prev text := coalesce(current_setting('app.master_change_apply', true), '');
begin
  if v_vno is null or p_tenant is null then return null; end if;
  if coalesce(p_vessel_id, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select id into v_vessel from public.vessels where id = p_vessel_id::uuid and tenant_id = p_tenant;
  end if;
  if v_vessel is null and v_name is not null then
    select id into v_vessel from public.vessels where tenant_id = p_tenant and upper(btrim(name)) = v_name order by created_at limit 1;
  end if;
  if v_vessel is null then
    if v_name is null then return null; end if;
    perform set_config('app.master_change_apply', '1', true);
    insert into public.vessels (tenant_id, name) values (p_tenant, v_name) returning id into v_vessel;
    perform set_config('app.master_change_apply', v_prev, true);
  end if;
  select id into v_voy from public.vessel_voyages
   where vessel_id = v_vessel and upper(btrim(coalesce(voyage, ''))) = v_vno order by created_at limit 1;
  if v_voy is null then
    perform set_config('app.master_change_apply', '1', true);
    insert into public.vessel_voyages (tenant_id, vessel_id, voyage, pol_etd, pod_eta, pol, pod)
    values (p_tenant, v_vessel, v_vno, p_etd, p_eta, nullif(btrim(coalesce(p_pol, '')), ''), nullif(btrim(coalesce(p_pod, '')), ''))
    returning id into v_voy;
    perform set_config('app.master_change_apply', v_prev, true);
  end if;
  return v_voy;
end $$;
revoke all on function public.kl_voyage_for(uuid, text, text, text, date, date, text, text) from public, anon, authenticated;

-- BEFORE INSERT OR UPDATE on bookings: keep the booking's vessel, voyage and dates equal to its voyage in the master.
create or replace function public.kl_booking_voyage_sync()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v public.vessel_voyages%rowtype; v_name text; v_relink boolean := false;
begin
  -- A change pushed from the master (kl_voyage_to_bookings) is taken as it is.
  if coalesce(current_setting('app.kl_voyage_push', true), '') = '1' then return new; end if;
  if tg_op = 'UPDATE' and (coalesce(new.cancelled, false) or coalesce(new.voided, false)) then return new; end if;

  if tg_op = 'INSERT' then
    v_relink := new.voyage_id is null;
  elsif new.voyage_id is not distinct from old.voyage_id
        and (new.vessel_name, new.voyage_no, new.vessel_id) is distinct from (old.vessel_name, old.voyage_no, old.vessel_id) then
    v_relink := true;  -- vessel or voyage typed or picked by name: find (or add) it in the master
  end if;

  if v_relink then
    if nullif(btrim(coalesce(new.voyage_no, '')), '') is null then
      new.voyage_id := null;
    else
      new.voyage_id := public.kl_voyage_for(new.tenant_id, new.vessel_id, new.vessel_name, new.voyage_no,
                                            (new.etd at time zone 'UTC')::date, (new.eta at time zone 'UTC')::date, new.pol, new.pod);
    end if;
  end if;

  if new.voyage_id is not null and (tg_op = 'INSERT' or v_relink or new.voyage_id is distinct from old.voyage_id) then
    select * into v from public.vessel_voyages where id = new.voyage_id;
    if found then
      select name into v_name from public.vessels where id = v.vessel_id;
      new.vessel_id   := v.vessel_id::text;
      new.vessel_name := coalesce(v_name, new.vessel_name);
      new.voyage_no   := coalesce(v.voyage, new.voyage_no);
      -- The master's date wins; a blank date in the master keeps the booking's own (and kl_booking_voyage_push fills the master).
      if v.pol_etd is not null then new.etd := v.pol_etd::timestamp at time zone 'UTC'; end if;
      if v.pod_eta is not null then new.eta := v.pod_eta::timestamp at time zone 'UTC'; end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists ab_kl_booking_voyage_sync on public.bookings;
create trigger ab_kl_booking_voyage_sync before insert or update on public.bookings
  for each row execute function public.kl_booking_voyage_sync();

-- AFTER INSERT OR UPDATE on bookings: a date typed on the booking goes to its voyage in the master (and from there to every other open
-- booking and freight job on it). Only a date that differs from the master is sent, so a push that came from the master stops here.
create or replace function public.kl_booking_voyage_push()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v public.vessel_voyages%rowtype; d_etd date; d_eta date; v_prev text;
begin
  if coalesce(current_setting('app.kl_voyage_push', true), '') = '1' then return null; end if;
  if new.voyage_id is null or coalesce(new.cancelled, false) or coalesce(new.voided, false) then return null; end if;
  if tg_op = 'UPDATE' and new.etd is not distinct from old.etd and new.eta is not distinct from old.eta
     and new.voyage_id is not distinct from old.voyage_id then return null; end if;
  select * into v from public.vessel_voyages where id = new.voyage_id;
  if not found then return null; end if;
  d_etd := (new.etd at time zone 'UTC')::date; d_eta := (new.eta at time zone 'UTC')::date;
  -- On a new link only blanks in the master are filled; an edit of the date on a linked booking replaces the master's date.
  if tg_op = 'UPDATE' and new.voyage_id is not distinct from old.voyage_id then
    if new.etd is not distinct from old.etd then d_etd := v.pol_etd; end if;
    if new.eta is not distinct from old.eta then d_eta := v.pod_eta; end if;
  else
    d_etd := coalesce(v.pol_etd, d_etd); d_eta := coalesce(v.pod_eta, d_eta);
  end if;
  if d_etd is not distinct from v.pol_etd and d_eta is not distinct from v.pod_eta then return null; end if;
  v_prev := coalesce(current_setting('app.master_change_apply', true), '');
  perform set_config('app.master_change_apply', '1', true);
  update public.vessel_voyages set pol_etd = d_etd, pod_eta = d_eta where id = v.id;
  perform set_config('app.master_change_apply', v_prev, true);
  return null;
end $$;

drop trigger if exists zz_kl_booking_voyage_push on public.bookings;
create trigger zz_kl_booking_voyage_push after insert or update on public.bookings
  for each row execute function public.kl_booking_voyage_push();

-- AFTER UPDATE on vessel_voyages: open NVOCC bookings on the voyage take its voyage number, vessel and dates
-- (RKS and Kinetic freight jobs already follow through voyage_dates_to_bookings).
create or replace function public.kl_voyage_to_bookings()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_name text; v_prev text;
begin
  if (new.voyage, new.pol_etd, new.pod_eta, new.vessel_id) is not distinct from (old.voyage, old.pol_etd, old.pod_eta, old.vessel_id) then
    return null;
  end if;
  select name into v_name from public.vessels where id = new.vessel_id;
  v_prev := coalesce(current_setting('app.kl_voyage_push', true), '');
  perform set_config('app.kl_voyage_push', '1', true);
  update public.bookings b
     set voyage_no = new.voyage, vessel_id = new.vessel_id::text, vessel_name = coalesce(v_name, b.vessel_name),
         etd = new.pol_etd::timestamp at time zone 'UTC', eta = new.pod_eta::timestamp at time zone 'UTC'
   where b.voyage_id = new.id and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
     and (b.voyage_no, b.vessel_id, b.vessel_name, b.etd, b.eta) is distinct from
         (new.voyage, new.vessel_id::text, coalesce(v_name, b.vessel_name),
          new.pol_etd::timestamp at time zone 'UTC', new.pod_eta::timestamp at time zone 'UTC');
  perform set_config('app.kl_voyage_push', v_prev, true);
  return null;
end $$;

drop trigger if exists zz_kl_voyage_to_bookings on public.vessel_voyages;
create trigger zz_kl_voyage_to_bookings after update on public.vessel_voyages
  for each row execute function public.kl_voyage_to_bookings();

-- AFTER UPDATE OF name on vessels: open NVOCC bookings and freight jobs on the vessel show the new name.
create or replace function public.sync_vessel_name()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare p_key_change text := coalesce(current_setting('app.key_change', true), ''); p_lifecycle_apply text := coalesce(current_setting('app.lifecycle_apply', true), ''); r record; v_prev text;
begin
  if new.name is not distinct from old.name then return null; end if;
  v_prev := coalesce(current_setting('app.kl_voyage_push', true), '');
  perform set_config('app.kl_voyage_push', '1', true);
  update public.bookings set vessel_name = new.name
   where vessel_id = new.id::text and not coalesce(cancelled, false) and not coalesce(voided, false)
     and vessel_name is distinct from new.name;
  perform set_config('app.kl_voyage_push', v_prev, true);
  -- Freight jobs: re-save the vessel so ff_voyage_fill copies the new name (same settings as voyage_dates_to_bookings).
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  for r in select id from public.ff_shipments
            where vessel_id = new.id and deleted_at is null and not coalesce(lc_closed, false)
              and coalesce(workflow_status, '') not in ('Cancelled', 'Closed') and vessel_name is distinct from new.name loop
    begin
      update public.ff_shipments set vessel_name = new.name where id = r.id;
    exception when others then null;  -- a locked booking keeps its old name; the rename itself never fails
    end;
  end loop;
  perform set_config('app.key_change', p_key_change, true);
  perform set_config('app.lifecycle_apply', p_lifecycle_apply, true);
  return null;
end $$;

drop trigger if exists zz_sync_vessel_name on public.vessels;
create trigger zz_sync_vessel_name after update of name on public.vessels
  for each row execute function public.sync_vessel_name();

commit;
