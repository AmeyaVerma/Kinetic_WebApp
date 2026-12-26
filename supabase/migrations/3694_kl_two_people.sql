-- A second run stops here and changes nothing; 3694_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3694 and signature = '(done)') then raise exception '3694 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3694 (C9): two people on one NVOCC booking. The refusal is there since REQ-033 (the version of the booking is checked on Save); what was missing is who the other person was and which fields they changed.
-- The smaller limits of a freight booking (guard_rks_booking_values: final port, volume, free days) already hold at Kinetic since round one, so nothing is needed there.
create or replace function public.kl_who_changed(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); a record;
begin
  if v_t is null or not public.can_read_nvocc() or public._portal_fenced() or not public.kl_tenant(v_t) then return null; end if;
  select l.actor_id, l.changed_at, l.action, l.old_data, l.new_data into a from public.audit_log l where l.tenant_id = v_t and l.table_name = 'bookings' and l.record_id = p_booking and l.action = 'UPDATE' order by l.changed_at desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('who', coalesce((select p.name from public.profiles p where p.id = a.actor_id), 'The ERP itself'), 'at', a.changed_at, 'what', (select string_agg(distinct c.what, ', ') from public._kl_change_lines('bookings', a.action, a.old_data, a.new_data) c));
end $function$;
revoke all on function public.kl_who_changed(uuid) from public, anon; grant execute on function public.kl_who_changed(uuid) to authenticated;

insert into public._functions_before (migration, signature, body) values (3694, '(done)', 'select 1');
notify pgrst, 'reload schema';
