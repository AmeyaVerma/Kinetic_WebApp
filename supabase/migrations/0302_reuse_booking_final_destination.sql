-- 0302: Reuse booking can carry the Final Destination (fpod, fpod_port_id). The column already exists on the booking and feeds the DSR FPOD column;
-- this only adds the two names to the list of fields reuse_booking may save, so the shared Add / Reuse form can send them.
-- It rewrites the live _booking_reuse_apply from its own definition (one replace), so nothing else in it can change.
do $mig$
declare d text; d2 text;
begin
  select pg_get_functiondef('public._booking_reuse_apply(uuid, jsonb, text, text, timestamptz, uuid, boolean)'::regprocedure) into d;
  d2 := replace(d, '''flight_no'',''chargeable_weight_kg'']', '''flight_no'',''chargeable_weight_kg'',''fpod'',''fpod_port_id'']');
  if d2 = d then raise exception '0302: the allowed-fields list was not found; nothing changed'; end if;
  execute d2;
end $mig$;
