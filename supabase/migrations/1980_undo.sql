-- Undo 1980. Takes the staff Finance lists and the two boxes away, and puts the bank feed's status and ping back to Admin only (as 1890).
drop function if exists public.fin_staff_ar(text, date, date);
drop function if exists public.fin_staff_ap(text, date, date);
drop function if exists public.fin_staff_receipts(date, date);
drop function if exists public._fin_staff_zoho_status(text, numeric, numeric, date);
drop function if exists public.zoho_bank_lines_staff(date, date);
delete from public.access_grants where key in ('fin.sales_register.view', 'fin.sales_register.use', 'fin.bank.view');
delete from public.access_items where key in ('fin.sales_register.view', 'fin.sales_register.use', 'fin.bank.view');
delete from public.access_catalogue where key in ('fin.sales_register.view', 'fin.sales_register.use', 'fin.bank.view');

create or replace function public.zoho_bank_feed_seen() returns void
language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.is_admin() or not public.zoho_bank_feed_tenant_on(v_t) then return; end if;
  insert into public.zoho_bank_feed_state (tenant_id, last_viewed_at) values (v_t, now())
  on conflict (tenant_id) do update set last_viewed_at = now()
   where zoho_bank_feed_state.last_viewed_at is null or zoho_bank_feed_state.last_viewed_at < now() - interval '30 seconds';
end $$;
revoke all on function public.zoho_bank_feed_seen() from public, anon;
grant execute on function public.zoho_bank_feed_seen() to authenticated;

-- What the page shows under the heading: is the feed on, the pace, the last good sync, the last error, calls used today.
create or replace function public.zoho_bank_feed_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); s public.zoho_bank_feed_state; v_last timestamptz; v_running boolean;
begin
  if not public.is_admin() then raise exception 'Only an Admin can see the bank feed.'; end if;
  select * into s from public.zoho_bank_feed_state where tenant_id = v_t;
  select max(started_at) into v_last from public.zoho_bank_feed_runs where tenant_id = v_t;
  select exists (select 1 from public.zoho_bank_feed_runs where tenant_id = v_t and finished_at is null and started_at > now() - interval '3 minutes') into v_running;
  return jsonb_build_object(
    'set_up', public.zoho_bank_feed_tenant_on(v_t),
    'enabled', public.zoho_bank_cfg('enabled', 'off') = 'on',
    'connected', exists (select 1 from public.zoho_connections where tenant_id = v_t and connected),
    'busy_minutes', public.zoho_bank_cfg('busy_minutes', '1')::int,
    'idle_minutes', public.zoho_bank_cfg('idle_minutes', '10')::int,
    'daily_call_cap', public.zoho_bank_cfg('daily_call_cap', '1000')::int,
    'calls_today', public.zoho_bank_calls_today(v_t),
    'last_ok_at', s.last_ok_at, 'last_run_at', v_last, 'running', v_running,
    'last_error', s.last_error, 'last_error_at', s.last_error_at, 'fail_count', coalesce(s.fail_count, 0));
end $$;
revoke all on function public.zoho_bank_feed_status() from public, anon;
grant execute on function public.zoho_bank_feed_status() to authenticated;
