-- 3362: three lists that every screen opens and counts from the same place (F63, F125, F57).
--   rks_unbilled()          bookings that have sailed, arrived or been delivered and have no tax invoice, on hold or not. Home counted 16 and
--                           the list it opened showed 37, because the list also counted bookings that have not sailed.
--   rks_rates_missing()     open bookings where buy, sell or the MBL freight terms are not entered. Admins only: staff never learn about buy.
--   rks_booking_line_invoices(booking)   the line invoices behind the profit, for Finance > one booking.
-- Needs 3360.

create function public._rks_unbilled(p_tenant uuid) returns table(booking_id uuid, sailed date, proforma boolean) language sql stable security definer set search_path to 'public' as $$
  select s.id, coalesce(g.sailed_on, g.etd), exists (select 1 from public.invoices i where i.ff_shipment_id = s.id and i.type = 'AR' and i.doc_kind = 'Proforma' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and not coalesce(i.is_test, false))
    from public.ff_shipments s join public.rks_booking_stages() g on g.ff_id = s.id
   where s.tenant_id = p_tenant and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false) and s.cancelled_at is null and coalesce(s.workflow_status, '') <> 'Cancelled' and (g.stage_no >= 1 or coalesce(s.lc_closed, false) or s.closed_at is not null)
     and not exists (select 1 from public.invoices i where i.ff_shipment_id = s.id and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and not coalesce(i.is_test, false)) $$;

create function public.rks_unbilled() returns table(booking_id uuid, ref text, customer text, sailed date, days integer, proforma boolean) language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_t is null or not public.is_rks_tenant(v_t) or not (public.acc_gate('acc.invoices.view', public.can_read_accounts()) or public.can('fin.rep.unbilled_jobs.view')) then return; end if;
  return query select u.booking_id, s.ref, s.customer_name, u.sailed, greatest((now() at time zone 'Asia/Kolkata')::date - u.sailed, 0), u.proforma from public._rks_unbilled(v_t) u join public.ff_shipments s on s.id = u.booking_id order by u.sailed nulls last, s.ref;
end $$;

create function public.rks_rates_missing() returns table(booking_id uuid, ref text, customer text, booking_type text, eta date, buy boolean, sell boolean, terms boolean, missing text[]) language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or not coalesce(public.is_admin(), false) or not public.is_rks_tenant(v_t) then raise exception 'Buy and sell are for Admins.' using errcode = 'insufficient_privilege'; end if;
  return query
  select x.id, x.ref, x.customer_name, x.booking_type, x.eta, not x.b, not x.s, not x.t, array_remove(array[case when not x.b then 'Buy' end, case when not x.s then 'Sell' end, case when not x.t then 'MBL freight terms' end], null)
    from (select f.id, f.ref, f.customer_name, f.booking_type, public.rks_ist_date(coalesce(f.pod_eta, f.eta)) eta, coalesce(f.mbl_freight_terms ~* '^(collect|prepaid)', false) t,
                 -- the rate itself, not the rupees: a rate of 1 stands in for the exchange rate, so a missing exchange rate never reads as a missing buy
                 public._rks_rate_inr(f.id, n.n, 1, 'buy') is not null b, public._rks_rate_inr(f.id, n.n, 1, 'sell') is not null s
            from public.ff_shipments f cross join lateral (select greatest(coalesce(nullif(substring(f.number_of_containers from '^\s*(\d+)'), '')::int, 0), (select count(*)::int from public.ff_containers k where k.ff_shipment_id = f.id)) n) n
           where f.tenant_id = v_t and f.deleted_at is null and f.parent_id is null and not coalesce(f.is_test, false) and f.cancelled_at is null and coalesce(f.workflow_status, '') <> 'Cancelled' and not coalesce(f.lc_closed, false) and f.closed_at is null
             and not coalesce(f.on_hold, false) and f.booking_type in ('Import', 'Export')) x
   where not (x.b and x.s and x.t) order by x.eta nulls last, x.ref;
end $$;

create function public.rks_booking_line_invoices(p_booking uuid) returns table(id text, no text, vendor text, day date, net_inr numeric, freight boolean, known boolean) language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  perform public.fin_gate(array['fin.drill.view']);
  if not public.is_rks_tenant(v_t) then return; end if;
  return query select b.bill_id, b.doc_no, b.vendor, b.day, b.net_inr, b.is_freight, b.known from public._rks_line_bills(v_t) b where b.ff_shipment_id = p_booking order by b.day desc nulls last, b.doc_no;
end $$;

-- Finance > Unbilled jobs: the same rule at RKS
do $mig$
declare v text := pg_get_functiondef('public._fin_core_fin_unbilled_jobs(text,date,date,date)'::regprocedure); o text := '       and (x.sailed is null or x.sailed <= coalesce(p_today, current_date))),';
begin
  if (length(v) - length(replace(v, o, ''))) <> length(o) then raise exception '3362: _fin_core_fin_unbilled_jobs is not as expected'; end if;
  execute replace(v, o, '       and case when public.is_rks_tenant(x.tenant_id) and x.tenant_id = public.auth_tenant_id() then x.booking_id in (select u.booking_id from public._rks_unbilled(x.tenant_id) u) else x.sailed is null or x.sailed <= coalesce(p_today, current_date) end),');
end $mig$;

revoke all on function public._rks_unbilled(uuid) from public, anon, authenticated; grant execute on function public._rks_unbilled(uuid) to service_role;
do $$ declare f text; begin
  foreach f in array array['rks_unbilled()', 'rks_rates_missing()', 'rks_booking_line_invoices(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated, service_role';
  end loop;
end $$;
