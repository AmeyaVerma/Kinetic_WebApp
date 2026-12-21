-- 2480 (Siddharth, 21 Dec 2026): Kinetic voyage master with cut-offs, kept in sync with every booking on the voyage.
--
-- His words (relayed from the main chat, 21 Dec 9:27 AM IST): a vessel + voyage master with VGM/SI cut-off, gate open, berthing,
-- sailing, ETA and ETD, addable from a booking or from the master, and in sync both ways across bookings and the master.
--
-- What this does
--   1. vessel_voyages gets vgm_cutoff, si_cutoff, gate_open, gate_close, cy_cutoff, berthing_at, sailing_at (date and time).
--   2. A Kinetic booking's vessels live in bookings.vessel_legs (one per vessel, more on transhipment). Each leg now carries voyageId,
--      the vessel_voyages row it sails on (picked, added in the pop-up, or found/added by vessel + voyage number via kl_voyage_for).
--      A booking that only has the flat vessel fields gets its first leg built from them the next time they change.
--   3. Booking -> master: a date, cut-off or terminal changed on a leg replaces it on the voyage; a newly linked leg fills only the
--      voyage's blanks (the voyage's own values win and are copied onto the leg).
--   4. Master -> bookings: a change on the voyage rewrites that field on every open booking leg on the voyage (cancelled and voided
--      bookings are left alone).
--   5. The flat booking fields stay in sync with the legs: vessel, voyage, voyage_id, ETD and cut-offs from the first leg, ETA from
--      the last leg (the final port), so lists, BLs and reports that read the flat fields keep working.
--
-- Leg keys <-> voyage columns
--   etaOrigin -> pol_eta, etdOrigin -> pol_etd, etaDestination -> pod_eta (dates, 'YYYY-MM-DD')
--   plannedGateOpen -> gate_open, plannedGateClose -> gate_close, plannedSiCutoff -> si_cutoff, plannedVgmCutoff -> vgm_cutoff,
--   plannedCyCutoff -> cy_cutoff, berthingAt -> berthing_at, sailingAt -> sailing_at (date and time in India time,
--   'YYYY-MM-DDTHH:MM', or 'YYYY-MM-DD' when the time is midnight), terminal -> terminal.
--
-- Loop guard: app.kl_voyage_push = '1' while the master writes to bookings (same flag as 2470).
-- Kinetic only in effect: RKS bookings are ff_shipments (untouched); bookings is the Kinetic NVOCC table.
-- Undo: 2480_undo.sql. Proof: 2480_proof.sql.

alter table public.vessel_voyages
  add column if not exists vgm_cutoff  timestamptz,
  add column if not exists si_cutoff   timestamptz,
  add column if not exists gate_open   timestamptz,
  add column if not exists gate_close  timestamptz,
  add column if not exists cy_cutoff   timestamptz,
  add column if not exists berthing_at timestamptz,
  add column if not exists sailing_at  timestamptz;

comment on column public.vessel_voyages.vgm_cutoff  is 'VGM cut-off (Kinetic voyage master, 2480). Synced with bookings.vessel_legs plannedVgmCutoff.';
comment on column public.vessel_voyages.si_cutoff   is 'SI cut-off (2480). Synced with legs plannedSiCutoff.';
comment on column public.vessel_voyages.gate_open   is 'Gate open (2480). Synced with legs plannedGateOpen.';
comment on column public.vessel_voyages.gate_close  is 'Gate close (2480). Synced with legs plannedGateClose.';
comment on column public.vessel_voyages.cy_cutoff   is 'CY cut-off (2480). Synced with legs plannedCyCutoff.';
comment on column public.vessel_voyages.berthing_at is 'Berthing (2480). Synced with legs berthingAt.';
comment on column public.vessel_voyages.sailing_at  is 'Sailing (2480). Synced with legs sailingAt.';

-- ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.kl_leg_ts(p text) returns timestamptz
language plpgsql stable set search_path to 'public' as $$
begin
  if nullif(btrim(coalesce(p, '')), '') is null then return null; end if;
  if p ~ '^\d{4}-\d{2}-\d{2}$' then return p::timestamp at time zone 'Asia/Kolkata'; end if;
  if p ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$' then return replace(p, 'T', ' ')::timestamp at time zone 'Asia/Kolkata'; end if;
  return p::timestamptz;  -- a full ISO time with its zone
exception when others then return null;
end $$;

create or replace function public.kl_leg_txt(t timestamptz) returns text
language sql stable set search_path to 'public' as $$
  select case when t is null then null
              when (t at time zone 'Asia/Kolkata')::time = '00:00' then to_char(t at time zone 'Asia/Kolkata', 'YYYY-MM-DD')
              else to_char(t at time zone 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI') end
$$;

create or replace function public.kl_leg_date(p text) returns date
language plpgsql immutable as $$
begin
  if p is null or p !~ '^\d{4}-\d{2}-\d{2}' then return null; end if;
  return left(p, 10)::date;
exception when others then return null;
end $$;

-- The leg keys that sync with a voyage.
create or replace function public.kl_leg_keys() returns text[] language sql immutable as $$
  select array['etaOrigin','etdOrigin','etaDestination','plannedGateOpen','plannedGateClose','plannedSiCutoff',
               'plannedVgmCutoff','plannedCyCutoff','berthingAt','sailingAt','terminal']
$$;

-- A voyage's value for one leg key, as the leg holds it (text).
create or replace function public.kl_voyage_leg_value(v public.vessel_voyages, k text) returns text
language sql stable set search_path to 'public' as $$
  select case k
    when 'etaOrigin'        then to_char(v.pol_eta, 'YYYY-MM-DD')
    when 'etdOrigin'        then to_char(v.pol_etd, 'YYYY-MM-DD')
    when 'etaDestination'   then to_char(v.pod_eta, 'YYYY-MM-DD')
    when 'plannedGateOpen'  then public.kl_leg_txt(v.gate_open)
    when 'plannedGateClose' then public.kl_leg_txt(v.gate_close)
    when 'plannedSiCutoff'  then public.kl_leg_txt(v.si_cutoff)
    when 'plannedVgmCutoff' then public.kl_leg_txt(v.vgm_cutoff)
    when 'plannedCyCutoff'  then public.kl_leg_txt(v.cy_cutoff)
    when 'berthingAt'       then public.kl_leg_txt(v.berthing_at)
    when 'sailingAt'        then public.kl_leg_txt(v.sailing_at)
    when 'terminal'         then nullif(btrim(coalesce(v.terminal, '')), '')
  end
$$;

-- Copy the voyage's values for p_keys onto a leg. With p_only_set, a blank on the voyage keeps the leg's own value.
create or replace function public.kl_leg_from_voyage(p_leg jsonb, v public.vessel_voyages, p_keys text[], p_only_set boolean)
returns jsonb language plpgsql stable set search_path to 'public' as $$
declare k text; val text; out jsonb := p_leg;
begin
  foreach k in array p_keys loop
    val := public.kl_voyage_leg_value(v, k);
    if val is null and p_only_set then continue; end if;
    out := out || jsonb_build_object(k, val);
  end loop;
  return out;
end $$;

-- Write a leg's values for p_keys onto the voyage. With p_fill_blanks only the voyage's blanks are filled.
create or replace function public.kl_voyage_from_leg(p_voyage uuid, p_leg jsonb, p_keys text[], p_fill_blanks boolean)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v public.vessel_voyages%rowtype; v_prev text; k text; changed boolean := false;
begin
  select * into v from public.vessel_voyages where id = p_voyage;
  if not found then return; end if;
  foreach k in array p_keys loop
    if p_fill_blanks and public.kl_voyage_leg_value(v, k) is not null then continue; end if;
    if public.kl_voyage_leg_value(v, k) is not distinct from nullif(p_leg->>k, '') then continue; end if;
    if p_fill_blanks and nullif(p_leg->>k, '') is null then continue; end if;
    changed := true;
    case k
      when 'etaOrigin'        then v.pol_eta     := public.kl_leg_date(p_leg->>k);
      when 'etdOrigin'        then v.pol_etd     := public.kl_leg_date(p_leg->>k);
      when 'etaDestination'   then v.pod_eta     := public.kl_leg_date(p_leg->>k);
      when 'plannedGateOpen'  then v.gate_open   := public.kl_leg_ts(p_leg->>k);
      when 'plannedGateClose' then v.gate_close  := public.kl_leg_ts(p_leg->>k);
      when 'plannedSiCutoff'  then v.si_cutoff   := public.kl_leg_ts(p_leg->>k);
      when 'plannedVgmCutoff' then v.vgm_cutoff  := public.kl_leg_ts(p_leg->>k);
      when 'plannedCyCutoff'  then v.cy_cutoff   := public.kl_leg_ts(p_leg->>k);
      when 'berthingAt'       then v.berthing_at := public.kl_leg_ts(p_leg->>k);
      when 'sailingAt'        then v.sailing_at  := public.kl_leg_ts(p_leg->>k);
      when 'terminal'         then v.terminal    := nullif(btrim(coalesce(p_leg->>k, '')), '');
      else changed := changed;
    end case;
  end loop;
  if not changed then return; end if;
  v_prev := coalesce(current_setting('app.master_change_apply', true), '');
  perform set_config('app.master_change_apply', '1', true);
  update public.vessel_voyages
     set pol_eta = v.pol_eta, pol_etd = v.pol_etd, pod_eta = v.pod_eta, gate_open = v.gate_open, gate_close = v.gate_close,
         si_cutoff = v.si_cutoff, vgm_cutoff = v.vgm_cutoff, cy_cutoff = v.cy_cutoff, berthing_at = v.berthing_at,
         sailing_at = v.sailing_at, terminal = v.terminal
   where id = p_voyage;
  perform set_config('app.master_change_apply', v_prev, true);
end $$;

-- A booking's first leg built from its flat vessel fields (bookings made before legs, or by the new-booking form).
create or replace function public.kl_flat_leg(b public.bookings) returns jsonb
language sql stable set search_path to 'public' as $$
  select case when nullif(btrim(coalesce(b.vessel_name, '')), '') is null and nullif(btrim(coalesce(b.voyage_no, '')), '') is null
              then '[]'::jsonb
         else jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
           'id', 'primary', 'vesselId', nullif(b.vessel_id, ''), 'vesselName', coalesce(b.vessel_name, ''), 'voyageNo', coalesce(b.voyage_no, ''),
           'voyageId', b.voyage_id, 'portId', null, 'terminal', nullif(btrim(coalesce(b.terminal, '')), ''),
           'etdOrigin', to_char((b.etd at time zone 'UTC')::date, 'YYYY-MM-DD'),
           'etaDestination', to_char((b.eta at time zone 'UTC')::date, 'YYYY-MM-DD'),
           'plannedGateOpen', public.kl_leg_txt(b.planned_gate_open), 'plannedGateClose', public.kl_leg_txt(b.planned_gate_close),
           'plannedSiCutoff', public.kl_leg_txt(b.planned_si_cutoff), 'plannedVgmCutoff', public.kl_leg_txt(b.planned_vgm_cutoff),
           'plannedCyCutoff', public.kl_leg_txt(b.planned_cy_cutoff)))
           -- keep the two text keys even when blank (the screen expects them)
           || jsonb_build_object('vesselName', coalesce(b.vessel_name, ''), 'voyageNo', coalesce(b.voyage_no, '')))
         end
$$;

-- ── booking BEFORE: link each leg to its voyage, then keep the flat fields in sync with the legs ─────────────────
create or replace function public.kl_bk_legs_sync() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  push boolean := coalesce(current_setting('app.kl_voyage_push', true), '') = '1';
  legs jsonb; oldlegs jsonb := '[]'; out jsonb := '[]'; e jsonb; o jsonb; n int; i int;
  vid uuid; relink boolean; v public.vessel_voyages%rowtype; v_name text; f jsonb; l jsonb;
begin
  -- Kinetic bookings only: another company's booking row is left exactly as written.
  if not public.kl_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'UPDATE' and (coalesce(new.cancelled, false) or coalesce(new.voided, false)) then return new; end if;
  legs := case when jsonb_typeof(new.vessel_legs) = 'array' then new.vessel_legs else '[]'::jsonb end;
  if tg_op = 'UPDATE' then
    oldlegs := case when jsonb_typeof(old.vessel_legs) = 'array' and jsonb_array_length(old.vessel_legs) > 0 then old.vessel_legs
                    else public.kl_flat_leg(old) end;
  end if;

  if jsonb_array_length(legs) = 0 then
    if push then return new; end if;
    -- Only build a first leg when the flat vessel fields are new or changed (an old booking left as it is stays as it is).
    if tg_op = 'UPDATE' and (new.vessel_name, new.voyage_no, new.vessel_id, new.voyage_id, new.etd, new.eta, new.terminal,
          new.planned_gate_open, new.planned_gate_close, new.planned_si_cutoff, new.planned_vgm_cutoff, new.planned_cy_cutoff)
        is not distinct from (old.vessel_name, old.voyage_no, old.vessel_id, old.voyage_id, old.etd, old.eta, old.terminal,
          old.planned_gate_open, old.planned_gate_close, old.planned_si_cutoff, old.planned_vgm_cutoff, old.planned_cy_cutoff) then
      return new;
    end if;
    legs := public.kl_flat_leg(new);
    if jsonb_array_length(legs) = 0 then return new; end if;
  end if;

  n := jsonb_array_length(legs);

  -- A screen that still writes the flat fields (and leaves the legs as they were): carry that edit onto the legs,
  -- vessel, voyage, ETD and cut-offs onto the first leg, ETA onto the last.
  if tg_op = 'UPDATE' and not push and new.vessel_legs is not distinct from old.vessel_legs
     and jsonb_typeof(old.vessel_legs) = 'array' and jsonb_array_length(old.vessel_legs) > 0 then
    f := legs -> 0;
    if (new.vessel_name, new.voyage_no, new.vessel_id) is distinct from (old.vessel_name, old.voyage_no, old.vessel_id) then
      f := f || jsonb_build_object('vesselName', coalesce(new.vessel_name, ''), 'voyageNo', coalesce(new.voyage_no, ''),
                                   'vesselId', nullif(new.vessel_id, ''), 'voyageId', null);
    elsif new.voyage_id is distinct from old.voyage_id then
      f := f || jsonb_build_object('voyageId', new.voyage_id);
    end if;
    if new.etd is distinct from old.etd then f := f || jsonb_build_object('etdOrigin', to_char((new.etd at time zone 'UTC')::date, 'YYYY-MM-DD')); end if;
    if new.planned_gate_open  is distinct from old.planned_gate_open  then f := f || jsonb_build_object('plannedGateOpen',  public.kl_leg_txt(new.planned_gate_open));  end if;
    if new.planned_gate_close is distinct from old.planned_gate_close then f := f || jsonb_build_object('plannedGateClose', public.kl_leg_txt(new.planned_gate_close)); end if;
    if new.planned_si_cutoff  is distinct from old.planned_si_cutoff  then f := f || jsonb_build_object('plannedSiCutoff',  public.kl_leg_txt(new.planned_si_cutoff));  end if;
    if new.planned_vgm_cutoff is distinct from old.planned_vgm_cutoff then f := f || jsonb_build_object('plannedVgmCutoff', public.kl_leg_txt(new.planned_vgm_cutoff)); end if;
    if new.planned_cy_cutoff  is distinct from old.planned_cy_cutoff  then f := f || jsonb_build_object('plannedCyCutoff',  public.kl_leg_txt(new.planned_cy_cutoff));  end if;
    if new.terminal is distinct from old.terminal then f := f || jsonb_build_object('terminal', new.terminal); end if;
    legs := jsonb_set(legs, '{0}', f);
    if new.eta is distinct from old.eta then
      legs := jsonb_set(legs, array[(n - 1)::text], (legs -> (n - 1)) || jsonb_build_object('etaDestination', to_char((new.eta at time zone 'UTC')::date, 'YYYY-MM-DD')));
    end if;
    new.vessel_legs := legs;  -- the AFTER trigger then sees the changed leg and sends it to the voyage
  end if;

  for i in 0 .. n - 1 loop
    e := legs -> i;
    o := null;
    select x into o from jsonb_array_elements(oldlegs) x where x->>'id' = e->>'id' limit 1;
    if not push then
      relink := o is null
             or (e->>'vesselName', e->>'voyageNo', e->>'vesselId') is distinct from (o->>'vesselName', o->>'voyageNo', o->>'vesselId')
             or (e->>'voyageId') is distinct from (o->>'voyageId');
      vid := null;
      if nullif(btrim(coalesce(e->>'voyageNo', '')), '') is null and nullif(e->>'voyageId', '') is null then
        vid := null;
      elsif nullif(e->>'voyageId', '') is not null and (o is null or (e->>'voyageId') is distinct from (o->>'voyageId')) then
        -- picked on the screen: use it if it is a voyage of this company
        select id into vid from public.vessel_voyages
         where id::text = e->>'voyageId' and (tenant_id = new.tenant_id or tenant_id is null);
      elsif relink then
        vid := public.kl_voyage_for(new.tenant_id, e->>'vesselId', e->>'vesselName', e->>'voyageNo',
                                    public.kl_leg_date(e->>'etdOrigin'), public.kl_leg_date(e->>'etaDestination'),
                                    case when i = 0 then new.pol end, case when i = n - 1 then new.pod end);
      else
        vid := nullif(e->>'voyageId', '')::uuid;
      end if;

      if vid is null then
        e := e || jsonb_build_object('voyageId', null);
      elsif relink or (e->>'voyageId') is distinct from vid::text then
        select * into v from public.vessel_voyages where id = vid;
        select name into v_name from public.vessels where id = v.vessel_id;
        e := e || jsonb_build_object('voyageId', vid, 'vesselId', v.vessel_id,
                                     'vesselName', coalesce(v_name, e->>'vesselName', ''), 'voyageNo', coalesce(v.voyage, e->>'voyageNo', ''));
        -- The voyage's own values win on a new link; its blanks keep the leg's values (the AFTER trigger fills them in).
        e := public.kl_leg_from_voyage(e, v, public.kl_leg_keys(), true);
      end if;
    end if;
    out := out || jsonb_build_array(e);
  end loop;

  new.vessel_legs := out;
  f := out -> 0; l := out -> (n - 1);
  new.vessel_id   := nullif(f->>'vesselId', '');
  new.vessel_name := coalesce(f->>'vesselName', new.vessel_name);
  new.voyage_no   := coalesce(f->>'voyageNo', new.voyage_no);
  new.voyage_id   := nullif(f->>'voyageId', '')::uuid;
  -- A key the leg does not carry leaves the booking's own value as it is.
  if f ? 'etdOrigin'      then new.etd := public.kl_leg_date(f->>'etdOrigin')::timestamp at time zone 'UTC'; end if;
  if l ? 'etaDestination' then new.eta := public.kl_leg_date(l->>'etaDestination')::timestamp at time zone 'UTC'; end if;
  if f ? 'plannedGateOpen'  then new.planned_gate_open  := public.kl_leg_ts(f->>'plannedGateOpen');  end if;
  if f ? 'plannedGateClose' then new.planned_gate_close := public.kl_leg_ts(f->>'plannedGateClose'); end if;
  if f ? 'plannedSiCutoff'  then new.planned_si_cutoff  := public.kl_leg_ts(f->>'plannedSiCutoff');  end if;
  if f ? 'plannedVgmCutoff' then new.planned_vgm_cutoff := public.kl_leg_ts(f->>'plannedVgmCutoff'); end if;
  if f ? 'plannedCyCutoff'  then new.planned_cy_cutoff  := public.kl_leg_ts(f->>'plannedCyCutoff');  end if;
  if nullif(f->>'terminal', '') is not null then new.terminal := f->>'terminal'; end if;
  return new;
end $$;

drop trigger if exists ab0_kl_bk_legs_sync on public.bookings;
-- 'ab0' runs before 'ab_kl_booking_voyage_sync' (2470) and the other 'ab_' / 'zz' triggers.
create trigger ab0_kl_bk_legs_sync before insert or update on public.bookings
  for each row execute function public.kl_bk_legs_sync();

-- 2470's flat-field link steps aside once a booking has legs (the legs trigger above has done the linking).
create or replace function public.kl_booking_voyage_sync()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v public.vessel_voyages%rowtype; v_name text; v_relink boolean := false;
begin
  if not public.kl_tenant(new.tenant_id) then return new; end if;  -- Kinetic bookings only
  if jsonb_typeof(new.vessel_legs) = 'array' and jsonb_array_length(new.vessel_legs) > 0 then return new; end if;
  -- A change pushed from the master (kl_voyage_to_bookings) is taken as it is.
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

-- ── booking AFTER: a leg's edit goes to its voyage (and from there to every other booking on it) ─────────────────
create or replace function public.kl_booking_voyage_push()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare legs jsonb; oldlegs jsonb := '[]'; e jsonb; o jsonb; keys text[]; k text;
begin
  if not public.kl_tenant(new.tenant_id) then return null; end if;  -- Kinetic bookings only
  if coalesce(current_setting('app.kl_voyage_push', true), '') = '1' then return null; end if;
  if coalesce(new.cancelled, false) or coalesce(new.voided, false) then return null; end if;
  legs := case when jsonb_typeof(new.vessel_legs) = 'array' then new.vessel_legs else '[]'::jsonb end;
  if jsonb_array_length(legs) = 0 then return null; end if;
  if tg_op = 'UPDATE' then
    oldlegs := case when jsonb_typeof(old.vessel_legs) = 'array' and jsonb_array_length(old.vessel_legs) > 0 then old.vessel_legs
                    else public.kl_flat_leg(old) end;
    if new.vessel_legs is not distinct from old.vessel_legs then return null; end if;
  end if;
  for e in select x from jsonb_array_elements(legs) x loop
    if nullif(e->>'voyageId', '') is null then continue; end if;
    o := null;
    select x into o from jsonb_array_elements(oldlegs) x where x->>'id' = e->>'id' limit 1;
    if o is not null and (o->>'voyageId') is not distinct from (e->>'voyageId') then
      keys := '{}';
      foreach k in array public.kl_leg_keys() loop
        if nullif(e->>k, '') is distinct from nullif(o->>k, '') then keys := keys || k; end if;
      end loop;
      if cardinality(keys) > 0 then perform public.kl_voyage_from_leg((e->>'voyageId')::uuid, e, keys, false); end if;
    else
      perform public.kl_voyage_from_leg((e->>'voyageId')::uuid, e, public.kl_leg_keys(), true);
    end if;
  end loop;
  return null;
end $function$;

-- ── voyage AFTER: a change on the master goes to every open booking on the voyage ───────────────────────────
create or replace function public.kl_voyage_to_bookings()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_name text; v_prev text; keys text[] := '{}'; k text; ident boolean;
begin
  -- Kinetic voyages only: RKS and Fedrex voyages never touch bookings from here.
  if not public.kl_tenant(new.tenant_id) then return null; end if;
  foreach k in array public.kl_leg_keys() loop
    if public.kl_voyage_leg_value(new, k) is distinct from public.kl_voyage_leg_value(old, k) then keys := keys || k; end if;
  end loop;
  ident := (new.voyage, new.vessel_id) is distinct from (old.voyage, old.vessel_id);
  if cardinality(keys) = 0 and not ident then return null; end if;
  select name into v_name from public.vessels where id = new.vessel_id;
  v_prev := coalesce(current_setting('app.kl_voyage_push', true), '');
  perform set_config('app.kl_voyage_push', '1', true);

  -- bookings with legs: rewrite the changed fields on each leg that sails on this voyage (the legs trigger keeps the flat fields in sync)
  with c as (
    select b.id,
           (select jsonb_agg(case when x->>'voyageId' = new.id::text
                                  then public.kl_leg_from_voyage(
                                         case when ident then x || jsonb_build_object('vesselId', new.vessel_id,
                                                'vesselName', coalesce(v_name, x->>'vesselName', ''), 'voyageNo', coalesce(new.voyage, ''))
                                              else x end, new, keys, false)
                                  else x end order by ord)
              from jsonb_array_elements(b.vessel_legs) with ordinality t(x, ord)) as nl
      from public.bookings b
     where jsonb_typeof(b.vessel_legs) = 'array'
       and b.vessel_legs @> jsonb_build_array(jsonb_build_object('voyageId', new.id::text))
       and not coalesce(b.cancelled, false) and not coalesce(b.voided, false))
  update public.bookings b set vessel_legs = c.nl from c where b.id = c.id and b.vessel_legs is distinct from c.nl;

  -- bookings still on the flat fields only (made before legs): as 2470, plus the cut-offs
  update public.bookings b
     set voyage_no = new.voyage, vessel_id = new.vessel_id::text, vessel_name = coalesce(v_name, b.vessel_name),
         etd = new.pol_etd::timestamp at time zone 'UTC', eta = new.pod_eta::timestamp at time zone 'UTC',
         planned_gate_open = new.gate_open, planned_gate_close = new.gate_close, planned_si_cutoff = new.si_cutoff,
         planned_vgm_cutoff = new.vgm_cutoff, planned_cy_cutoff = new.cy_cutoff
   where b.voyage_id = new.id and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
     and (jsonb_typeof(b.vessel_legs) is distinct from 'array' or jsonb_array_length(b.vessel_legs) = 0)
     and (b.voyage_no, b.vessel_id, b.vessel_name, b.etd, b.eta, b.planned_gate_open, b.planned_gate_close, b.planned_si_cutoff,
          b.planned_vgm_cutoff, b.planned_cy_cutoff) is distinct from
         (new.voyage, new.vessel_id::text, coalesce(v_name, b.vessel_name), new.pol_etd::timestamp at time zone 'UTC',
          new.pod_eta::timestamp at time zone 'UTC', new.gate_open, new.gate_close, new.si_cutoff, new.vgm_cutoff, new.cy_cutoff);

  perform set_config('app.kl_voyage_push', v_prev, true);
  return null;
end $function$;

-- Bookings on a voyage, for the voyage master's "bookings on this voyage" list (any leg, not only the first).
create index if not exists bookings_vessel_legs_gin on public.bookings using gin (vessel_legs jsonb_path_ops);

create or replace function public.kl_voyage_bookings(p_voyage uuid)
returns table (id uuid, booking_ref text, booking_party_name text, pol text, pod text, etd timestamptz, eta timestamptz,
               leg_no int, legs int, workflow_status text)
language sql stable security invoker set search_path to 'public' as $$
  select b.id, b.booking_ref, b.booking_party_name, b.pol, b.pod, b.etd, b.eta,
         coalesce((select ord::int from jsonb_array_elements(case when jsonb_typeof(b.vessel_legs) = 'array' then b.vessel_legs else '[]' end)
                     with ordinality t(x, ord) where x->>'voyageId' = p_voyage::text limit 1), 1),
         greatest(jsonb_array_length(case when jsonb_typeof(b.vessel_legs) = 'array' then b.vessel_legs else '[]' end), 1),
         b.workflow_status
    from public.bookings b
   where not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
     and (b.voyage_id = p_voyage
          or (jsonb_typeof(b.vessel_legs) = 'array' and b.vessel_legs @> jsonb_build_array(jsonb_build_object('voyageId', p_voyage::text))))
   order by b.etd nulls last, b.booking_ref
$$;
grant execute on function public.kl_voyage_bookings(uuid) to authenticated;
