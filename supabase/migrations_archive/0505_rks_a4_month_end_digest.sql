-- 0505 (RKS 10 Dec spec, A4): month-end checklist and Monday digest. The checklist is counts worked out live (nothing stored). The digest is queued in
-- notification_outbox as 'Queued' with provider 'off:system@rks-global.com', one per Admin per week; no sender is connected, so nothing is sent.
-- First: rks_warnings() (0503) is also called from the security-definer digest, so it must filter by company itself instead of relying on RLS.
do $fix$ declare d text := pg_get_functiondef('public.rks_warnings'::regproc);
begin
  if position('f.tenant_id = public.auth_tenant_id()' in d) = 0 then
    execute replace(d, 'where not f.is_test and f.deleted_at is null', 'where f.tenant_id = public.auth_tenant_id() and not f.is_test and f.deleted_at is null');
  end if;
end $fix$;

create or replace function public.rks_month_end()
returns table (item text, n integer, link text)
language plpgsql stable security invoker set search_path to 'public'
as $$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_first date := date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date; d int;
begin
  if v_t is null or not (public.is_admin() or public.can('mail.digest.use')) then return; end if;
  return query select 'Delivered bookings with no invoice'::text, count(*)::int, '/freight'::text from public.rks_warnings() w where w.rule = 'delivered_no_invoice';
  return query select 'Invoices still in draft'::text, count(*)::int, '/accounts'::text from public.invoices i where i.tenant_id = v_t and not i.is_test and i.deleted_at is null and lower(coalesce(i.status, '')) = 'draft';
  return query select 'Invoices overdue and unpaid'::text, count(*)::int, '/accounts'::text from public.invoices i
    where i.tenant_id = v_t and not i.is_test and i.deleted_at is null and i.paid_at is null and i.due_date < v_today and lower(coalesce(i.status, '')) not in ('draft', 'void', 'cancelled', 'paid');
  return query select 'Open bookings with ETD passed, not sailed'::text, count(*)::int, '/freight'::text from public.rks_warnings() w where w.rule = 'etd_passed';
  return query select 'Open bookings with no activity for 30 days'::text, count(*)::int, '/freight?kpi=stale'::text from public.ff_shipments f
    where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false) and coalesce(f.lc_last_at, f.created_at) < now() - interval '30 days';
  select count(*) into d from generate_series(v_first, v_today, interval '1 day') g(x) where extract(isodow from g.x) <> 7
     and not exists (select 1 from public.fx_rates r where r.rate_date = g.x::date and r.currency = 'USD' and r.tenant_id = v_t);
  return query select 'Days this month with no exchange rate (Mon to Sat)'::text, d, '/'::text;
end $$;
revoke all on function public.rks_month_end() from public, anon;
grant execute on function public.rks_month_end() to authenticated;

create or replace function public.rks_queue_monday_digest()
returns integer language plpgsql security definer set search_path to 'public'
as $$
declare v_t uuid := public.auth_tenant_id(); v_mon date := date_trunc('week', (now() at time zone 'Asia/Kolkata'))::date; v_body text; r record; k int := 0; v_open int; v_arr int;
begin
  if v_t is null or not (public.is_admin() or public.can('mail.digest.use')) then raise exception 'You are not allowed to queue the digest'; end if;
  select count(*) into v_open from public.ff_shipments f where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false);
  select count(*) into v_arr from public.ff_shipments f where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
     and coalesce(f.fpod_eta, f.pod_eta, f.eta)::date between v_mon and v_mon + 6;
  select 'Open bookings: ' || v_open || E'\nArriving this week: ' || v_arr || E'\nWarnings open: ' || (select count(*) from public.rks_warnings()) || E'\n\nMonth-end checklist:\n'
         || coalesce(string_agg('  - ' || m.item || ': ' || m.n, E'\n'), '  (nothing to show)') into v_body from public.rks_month_end() m;
  for r in select id, email from public.profiles where tenant_id = v_t and role = 'admin' and lower(coalesce(status, '')) = 'active' and nullif(trim(email), '') is not null loop
    if not exists (select 1 from public.notification_outbox where tenant_id = v_t and event_type = 'monday_digest' and entity_id = v_mon::text || '|' || r.id::text) then
      insert into public.notification_outbox (tenant_id, event_type, channel, recipient, recipient_user, subject, body, entity_type, entity_id, status, provider)
      values (v_t, 'monday_digest', 'email', r.email, r.id, 'Weekly digest, week of ' || to_char(v_mon, 'DD Mon YYYY'), v_body, 'monday_digest', v_mon::text || '|' || r.id::text, 'Queued', 'off:system@rks-global.com');
      k := k + 1;
    end if;
  end loop;
  return k;
end $$;
revoke all on function public.rks_queue_monday_digest() from public, anon;
grant execute on function public.rks_queue_monday_digest() to authenticated;
