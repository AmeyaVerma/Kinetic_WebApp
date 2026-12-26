-- 3317 (audit F145). RKS: small checks that were missing.
--   GSTIN: the last character is a check digit; a typing mistake is refused when the GSTIN is added or changed. Existing records are left alone.
--   Booking: FPOD cannot be the loading port, the volume cannot be negative, free days are 0 to 120. Only checked when the value changes.
--   Reasons for going past a rule (KYC, DO before payment, release) are at least 10 letters.
--   Voyage dates: refused when somebody else changed them after this person opened them.
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.guard_gstin()', $a$  if v is not null then raise$a$, $b$  if v is null and nullif(btrim(coalesce(new.gstin, '')), '') is not null and (tg_op = 'INSERT' or new.gstin is distinct from old.gstin)
     and public.is_rks_tenant(new.tenant_id) and not public._gstin_ok(upper(btrim(new.gstin))) then
    v := 'This GSTIN has a typing mistake: its last character does not match the rest. Check it against the customer''s GST certificate.';
  end if;
  if v is not null then raise$b$],
    array['public.kyc_override_grant(uuid,text)', $a$if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the reason for allowing this party.' using$a$,
      $b$if length(btrim(coalesce(p_reason, ''))) < (case when public.is_rks_tenant(v_t) then 10 else 3 end) then raise exception 'Write the reason for allowing this party%', case when public.is_rks_tenant(v_t) then ' (10 letters or more).' else '.' end using$b$],
    array['public.ff_do_payment_guard()', $a$length(trim(coalesce(new.note, ''))) >= 3 then$a$, $b$length(regexp_replace(trim(coalesce(new.note, '')), '^Released without full payment:\s*', '', 'i')) >= 10 then$b$],
    array['public.ff_do_payment_guard()', $a$Give a reason to release it anyway.$a$, $b$Give a reason of 10 letters or more to release it anyway.$b$],
    array['public.override_release(uuid,uuid,text)', $a$then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;$a$, $b$then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if public.is_rks_tenant(public.auth_tenant_id()) and length(trim(p_reason)) < 10 then raise exception 'Write the reason in 10 letters or more.' using errcode = 'restrict_violation'; end if;$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3317: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

create or replace function public.guard_rks_booking_values() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_ins boolean := tg_op = 'INSERT';
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if (v_ins or new.fpod is distinct from old.fpod or new.port_of_loading is distinct from old.port_of_loading or new.fpod_port_id is distinct from old.fpod_port_id or new.port_of_loading_id is distinct from old.port_of_loading_id)
     and ((new.fpod_port_id is not null and new.fpod_port_id = new.port_of_loading_id) or (nullif(lower(btrim(coalesce(new.fpod, ''))), '') is not null and lower(btrim(new.fpod)) = lower(btrim(coalesce(new.port_of_loading, ''))))) then
    raise exception 'The final port (FPOD) cannot be the same as the loading port.' using errcode = 'restrict_violation';
  end if;
  if new.volume_m3 < 0 and (v_ins or new.volume_m3 is distinct from old.volume_m3) then raise exception 'The volume cannot be less than zero.' using errcode = 'restrict_violation'; end if;
  if (new.free_days < 0 or new.free_days > 120) and (v_ins or new.free_days is distinct from old.free_days) then raise exception 'Free days must be from 0 to 120.' using errcode = 'restrict_violation'; end if;
  return new;
end $$;
revoke all on function public.guard_rks_booking_values() from public, anon, authenticated;
drop trigger if exists ab_rks_booking_values on public.ff_shipments;
create trigger ab_rks_booking_values before insert or update of fpod, fpod_port_id, port_of_loading, port_of_loading_id, volume_m3, free_days on public.ff_shipments for each row execute function public.guard_rks_booking_values();

-- the dates the person saw when opening Edit; the older call without them still works
create or replace function public.set_voyage_dates_seen(p_voyage uuid, p_pol_eta date, p_pol_etd date, p_pod_eta date, p_seen jsonb) returns void language plpgsql security definer set search_path to 'public' as $$
declare v public.vessel_voyages%rowtype;
begin
  select * into v from public.vessel_voyages where id = p_voyage and tenant_id = public.auth_tenant_id() for update;
  if found and ((v.pol_eta::date) is distinct from nullif(p_seen ->> 'pol_eta', '')::date or (v.pol_etd::date) is distinct from nullif(p_seen ->> 'pol_etd', '')::date or (v.pod_eta::date) is distinct from nullif(p_seen ->> 'pod_eta', '')::date) then
    raise exception 'Someone changed this voyage''s dates since you opened the booking. Press Cancel, look at the new dates, then change them again if needed.' using errcode = 'restrict_violation';
  end if;
  perform public.set_voyage_dates(p_voyage, p_pol_eta, p_pol_etd, p_pod_eta);
end $$;
revoke all on function public.set_voyage_dates_seen(uuid, date, date, date, jsonb) from public, anon;
grant execute on function public.set_voyage_dates_seen(uuid, date, date, date, jsonb) to authenticated;
