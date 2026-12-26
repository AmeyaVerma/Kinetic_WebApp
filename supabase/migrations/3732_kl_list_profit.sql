-- A second run stops here and changes nothing; 3732_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3732 and signature = '(done)') then raise exception '3732 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3732 (joining round two): the Profit column of the NVOCC bookings list is the figure Finance and the Company report show (3640), in one answer for the whole list.
-- Admins only, as kl_booking_profit. A booking with a cost missing has no profit, and its missing costs are named. With the switch nv_profit off: no rows.
create function public.kl_booking_profits() returns table(booking_id uuid, profit numeric, missing text[]) language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_t is null or not coalesce(public.kl_sees_profit(), false) then raise exception 'Profit is for Admins.' using errcode = 'insufficient_privilege'; end if;
  if not public.kl_tenant(v_t) or not public.feature_on(v_t, 'nv_profit') then return; end if;
  return query select p.booking_id, case when cardinality(p.missing) = 0 then p.profit end, p.missing from public._kl_nv_profit_all(v_t, null) p where p.booking_id is not null;
end $function$;
revoke all on function public.kl_booking_profits() from public, anon;
grant execute on function public.kl_booking_profits() to authenticated, service_role;

insert into public._functions_before (migration, signature, body) values (3732, '(done)', 'select 1');
notify pgrst, 'reload schema';
