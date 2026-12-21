-- Undo 2480: back to the 2470 voyage sync (flat booking fields only). Drops the voyage cut-off columns and what they hold.
drop trigger if exists ab0_kl_bk_legs_sync on public.bookings;
drop function if exists public.kl_bk_legs_sync();
drop function if exists public.kl_voyage_bookings(uuid);
drop index if exists public.bookings_vessel_legs_gin;

CREATE OR REPLACE FUNCTION public.kl_booking_voyage_sync()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare v public.vessel_voyages%rowtype; v_name text; v_relink boolean := false;
begin
  if coalesce(current_setting('app.kl_voyage_push', true), '') = '1' then return new; end if;
  if tg_op = 'UPDATE' and (coalesce(new.cancelled, false) or coalesce(new.voided, false)) then return new; end if;
  if tg_op = 'INSERT' then
    v_relink := new.voyage_id is null;
  elsif new.voyage_id is not distinct from old.voyage_id
        and (new.vessel_name, new.voyage_no, new.vessel_id) is distinct from (old.vessel_name, old.voyage_no, old.vessel_id) then
    v_relink := true;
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
      if v.pol_etd is not null then new.etd := v.pol_etd::timestamp at time zone 'UTC'; end if;
      if v.pod_eta is not null then new.eta := v.pod_eta::timestamp at time zone 'UTC'; end if;
    end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.kl_booking_voyage_push()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare v public.vessel_voyages%rowtype; d_etd date; d_eta date; v_prev text;
begin
  if coalesce(current_setting('app.kl_voyage_push', true), '') = '1' then return null; end if;
  if new.voyage_id is null or coalesce(new.cancelled, false) or coalesce(new.voided, false) then return null; end if;
  if tg_op = 'UPDATE' and new.etd is not distinct from old.etd and new.eta is not distinct from old.eta
     and new.voyage_id is not distinct from old.voyage_id then return null; end if;
  select * into v from public.vessel_voyages where id = new.voyage_id;
  if not found then return null; end if;
  d_etd := (new.etd at time zone 'UTC')::date; d_eta := (new.eta at time zone 'UTC')::date;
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
end $function$;

CREATE OR REPLACE FUNCTION public.kl_voyage_to_bookings()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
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
end $function$;

drop function if exists public.kl_flat_leg(public.bookings);
drop function if exists public.kl_voyage_from_leg(uuid, jsonb, text[], boolean);
drop function if exists public.kl_leg_from_voyage(jsonb, public.vessel_voyages, text[], boolean);
drop function if exists public.kl_voyage_leg_value(public.vessel_voyages, text);
drop function if exists public.kl_leg_keys();
drop function if exists public.kl_leg_date(text);
drop function if exists public.kl_leg_txt(timestamptz);
drop function if exists public.kl_leg_ts(text);
alter table public.vessel_voyages
  drop column if exists vgm_cutoff, drop column if exists si_cutoff, drop column if exists gate_open, drop column if exists gate_close,
  drop column if exists cy_cutoff, drop column if exists berthing_at, drop column if exists sailing_at;
-- Note: legs that 2480 built on bookings stay (vessel_legs with voyageId); the screens read them as before.
