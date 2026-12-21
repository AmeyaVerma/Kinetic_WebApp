-- 2450 (Siddharth, 21 Dec): Kinetic BL numbers are KL + POL + POD + 6 digits, the port parts being the last 3 letters of the
-- UN/LOCODE (Sohar to Nhava Sheva = KLSOHNSA000000, Bandar Abbas to Jebel Ali = KLBNDJEA000000). His words: "you can go with
-- 000000 for now, i'll tell you where to start later". So:
--   * the first number is 000000 until an Admin sets another start in Settings > Numbers;
--   * one running count across every lane by default, or a count per lane (switch in the same place);
--   * the counter never restarts in April (fy_code 'ALL').
-- Replaces KLMTD + FY + 6 digits for NEW Kinetic BLs only. No BL exists in the ERP yet (bls had 0 rows on 21 Dec), and the
-- numbers on the 62 loaded bookings (hbl_no / mbl_no, highest KLSOHNSA000542) are never handed out again.
-- Kinetic only: RKS and Fedrex rows and their series are not touched. Idempotent. Undo: 2450_undo.sql. Checks: 2450_proof.sql.

alter table public.company_settings add column if not exists bl_lane_start integer not null default 0;
alter table public.company_settings add column if not exists bl_lane_per_lane boolean not null default false;
comment on column public.company_settings.bl_lane_start is 'Kinetic BL number (KL+POL+POD+6 digits): the first running number of a count. Set in Settings > Numbers (2450).';
comment on column public.company_settings.bl_lane_per_lane is 'Kinetic BL number: false = one running count across all lanes, true = a count per POL+POD lane (2450).';

-- The counter key: one series, or one per lane.
create or replace function public.kl_bl_counter_key(p_lane text, p_per_lane boolean)
returns text language sql immutable as $$
  select case when p_per_lane then 'kl_bl:' || p_lane else 'kl_bl' end
$$;

-- True when this BL number is already used anywhere in the company: a BL in the ERP, or a number on a booking
-- (the old software's numbers sit in bookings.hbl_no / mbl_no, sometimes as "A,B").
create or replace function public.kl_bl_number_taken(p_tenant uuid, p_no text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.bls where bl_number = p_no)
      or exists (select 1 from public.bookings b
                  where b.tenant_id = p_tenant
                    and (p_no = any (string_to_array(replace(coalesce(b.hbl_no, ''), ' ', ''), ','))
                      or p_no = any (string_to_array(replace(coalesce(b.mbl_no, ''), ' ', ''), ','))))
$$;

-- Gives the next BL number for a lane. p_pol / p_pod are the 3-letter port parts (SOH, NSA ...).
create or replace function public.next_kl_bl_number(p_pol text, p_pod text)
returns text language plpgsql security definer set search_path to 'public' as $$
declare
  v_tenant uuid := public.auth_tenant_id();
  v_pol text := upper(trim(coalesce(p_pol, '')));
  v_pod text := upper(trim(coalesce(p_pod, '')));
  v_start int;
  v_per_lane boolean;
  v_key text;
  v_n int;
  v_no text;
  v_tries int := 0;
begin
  if v_tenant is null then raise exception 'no tenant in session'; end if;
  if not public.kl_tenant(v_tenant) then raise exception 'Lane BL numbers are for Kinetic Line only'; end if;
  if v_pol !~ '^[A-Z]{3}$' or v_pod !~ '^[A-Z]{3}$' then
    raise exception 'The port of loading and port of discharge need a 3-letter port code each (got "%" and "%")', p_pol, p_pod;
  end if;
  select coalesce(bl_lane_start, 0), coalesce(bl_lane_per_lane, false) into v_start, v_per_lane
    from public.company_settings where tenant_id = v_tenant limit 1;
  v_start := coalesce(v_start, 0);
  v_key := public.kl_bl_counter_key(v_pol || v_pod, coalesce(v_per_lane, false));
  loop
    insert into public.document_sequences (tenant_id, series, fy_code, last_value)
    values (v_tenant, v_key, 'ALL', v_start)
    on conflict (tenant_id, series, fy_code)
      do update set last_value = greatest(public.document_sequences.last_value + 1, v_start)
    returning last_value into v_n;
    if v_n > 999999 then raise exception 'The BL running number has passed 999999'; end if;
    v_no := 'KL' || v_pol || v_pod || lpad(v_n::text, 6, '0');
    -- Never hand out a number that is already on a BL or a booking (an old number, or a start set below one in use).
    exit when not public.kl_bl_number_taken(v_tenant, v_no);
    v_tries := v_tries + 1;
    if v_tries > 1000 then raise exception 'Could not find a free BL number after 1000 tries'; end if;
  end loop;
  return v_no;
end;
$$;

-- What Settings > Numbers shows: the start, the switch, and the next number for a sample lane.
create or replace function public.kl_bl_number_settings()
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_tenant uuid := public.auth_tenant_id();
  v_start int; v_per_lane boolean; v_last int; v_given int;
begin
  if v_tenant is null or not public.kl_tenant(v_tenant) then return null; end if;
  select coalesce(bl_lane_start, 0), coalesce(bl_lane_per_lane, false) into v_start, v_per_lane
    from public.company_settings where tenant_id = v_tenant limit 1;
  select last_value into v_last from public.document_sequences where tenant_id = v_tenant and series = 'kl_bl' and fy_code = 'ALL';
  select count(*) into v_given from public.bls b join public.bookings k on k.id = b.booking_id
   where k.tenant_id = v_tenant and b.bl_number ~ '^KL[A-Z]{6}[0-9]{6}$';
  return jsonb_build_object('start', coalesce(v_start, 0), 'per_lane', coalesce(v_per_lane, false),
                            'one_series_last', v_last, 'given', v_given);
end;
$$;

-- Admin: set where the count starts and whether it is one series or per lane.
-- A new start only ever moves counters forward, so a number already given is never given again.
create or replace function public.set_kl_bl_numbering(p_start int, p_per_lane boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_tenant uuid := public.auth_tenant_id();
begin
  if v_tenant is null or not public.kl_tenant(v_tenant) then raise exception 'Kinetic Line only'; end if;
  if not public.is_admin() then raise exception 'Only an Admin can change BL numbering'; end if;
  if p_start is null or p_start < 0 or p_start > 999999 then raise exception 'The start must be between 0 and 999999'; end if;
  update public.company_settings set bl_lane_start = p_start, bl_lane_per_lane = coalesce(p_per_lane, false)
   where tenant_id = v_tenant;
  -- Counters already running jump to the new start (minus one, as the next call adds one); never backwards.
  update public.document_sequences set last_value = greatest(last_value, p_start - 1)
   where tenant_id = v_tenant and fy_code = 'ALL' and (series = 'kl_bl' or series like 'kl_bl:%');
  return public.kl_bl_number_settings();
end;
$$;

revoke all on function public.kl_bl_number_taken(uuid, text) from public, anon;
revoke all on function public.next_kl_bl_number(text, text) from public, anon;
revoke all on function public.kl_bl_number_settings() from public, anon;
revoke all on function public.set_kl_bl_numbering(int, boolean) from public, anon;
grant execute on function public.next_kl_bl_number(text, text) to authenticated;
grant execute on function public.kl_bl_number_settings() to authenticated;
grant execute on function public.set_kl_bl_numbering(int, boolean) to authenticated;
