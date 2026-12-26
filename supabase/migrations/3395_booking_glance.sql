-- 3395 (RKS audit F176, F185, mockup 5). What the top of the booking page shows, in one read: when it was booked, sailed, arrived, paid, released and returned, and how many containers are
-- back. Words and dates only, never an amount, so every person who may open the booking gets the same answer. RKS only.
create or replace function public.rks_booking_glance(p_ff uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); s public.ff_shipments%rowtype; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_imp boolean; st record; d record; g record; v_pay text; v_paid_on date; v_missing text[];
begin
  if v_t is null or not public.is_rks_tenant(v_t) or not public.can_read_ff() or public._portal_fenced() then return null; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = v_t and deleted_at is null;
  if not found then return null; end if;
  v_imp := coalesce(s.booking_type, 'Import') = 'Import';
  select * into st from public.rks_booking_stage(p_ff) limit 1;
  select count(*)::int n, count(x.returned_on)::int back, min(x.last_day) filter (where x.returned_on is null) last_day, count(*) filter (where x.returned_on is null and x.started_on is not null and x.last_day is null)::int no_day, min(x.started_on) started
    into d from public._container_days(v_t, true, p_ff) x where x.container_id is not null;
  select count(*)::int n, count(c.gate_in_on)::int gated, max(c.gate_in_on) gated_on, max(c.empty_dropoff_on) back_on, count(*) filter (where nullif(btrim(coalesce(c.container_no, '')), '') is null)::int no_number into g from public.ff_containers c where c.ff_shipment_id = p_ff;
  select p.pay_status into v_pay from public.rks_booking_pay_status(array[p_ff]) p;
  v_missing := public._rks_sales_missing(p_ff);
  if v_pay = 'Paid' then select max(r.d) into v_paid_on from (select max((i.paid_at at time zone 'Asia/Kolkata')::date) d from public.invoices i where i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null and coalesce(i.status, '') = 'Paid') r; end if;
  return jsonb_build_object('import', v_imp,
    'booked', coalesce(public._ff_tick_date(p_ff, case when v_imp then 'imp_request' else 'exp_request' end), (s.created_at at time zone 'Asia/Kolkata')::date),
    'sailed', coalesce(st.stage_no, 0) >= 1, 'sailed_on', case when coalesce(st.stage_no, 0) >= 1 then coalesce(public._ff_tick_date(p_ff, case when v_imp then 'imp_on_board' else 'exp_sailed' end), case when s.dsr_on_board <= v_today then s.dsr_on_board end, public.rks_ist_date(coalesce(s.pol_etd, s.etd)))
      else coalesce(public.rks_ist_date(coalesce(s.pol_etd, s.etd)), s.dsr_on_board) end, -- not sailed yet: the ETD itself, never an on-board date typed ahead (RKSF2627000044 would say "ETD has passed")
    'arrived', coalesce(st.stage_no, 0) >= 3, 'arrived_on', case when v_imp then coalesce(public._ff_tick_date(p_ff, 'imp_discharged'), d.started) else public.rks_ist_date(coalesce(s.pod_eta, s.eta)) end, 'eta', public.rks_ist_date(coalesce(s.pod_eta, s.eta)),
    'pay', coalesce(v_pay, 'Not invoiced'), 'paid_on', v_paid_on, 'freight_missing', 'freight' = any (v_missing), 'local_missing', 'local' = any (v_missing),
    'do_on', public._ff_tick_date(p_ff, 'imp_do_release_cha'), 'do_skipped', exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id where t.ff_shipment_id = p_ff and l.code = 'imp_do_release_cha' and t.unticked_at is null and t.skipped),
    'do_in', public._ff_tick_date(p_ff, 'imp_do_received') is not null, 'do_valid', s.do_valid_upto,
    'bl_on', public._ff_tick_date(p_ff, 'exp_bl_released'), 'gated', g.gated, 'gated_on', case when g.n > 0 and g.gated = g.n then g.gated_on end, 'cutoff', (s.planned_cy_cutoff at time zone 'Asia/Kolkata')::date,
    'boxes', g.n, 'no_number', g.no_number, 'back', coalesce(d.back, 0), 'back_on', case when g.n > 0 and coalesce(d.back, 0) >= g.n then coalesce(g.back_on, public._ff_tick_date(p_ff, 'imp_empty_drop')) end, 'last_day', d.last_day, 'no_last_day', coalesce(d.no_day, 0) > 0,
    'closed_on', case when s.closed_at is not null and (s.reopen_until is null or s.reopen_until < now()) then (s.closed_at at time zone 'Asia/Kolkata')::date end, 'today', v_today);
end $$;
revoke all on function public.rks_booking_glance(uuid) from public, anon;
grant execute on function public.rks_booking_glance(uuid) to authenticated;
