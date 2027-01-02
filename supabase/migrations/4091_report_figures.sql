-- 4091 (kr/168): Lines, Lanes, Map, Turnaround and Free days of the Company report (January changes 26 to 31 and 36), RKS and Kinetic, Admins only.
-- Per booking: the ETD, the ETA, the arrival that was recorded, its roll-overs, the days the ETD or ETA moved later (booking_timeline, 4090), the day of its first
-- Tax Invoice, the day it was closed and its free days at the destination. Bookings, TEUs and customers come from company_figures (4083), rates from rates_board (4084),
-- running containers from rks_detention_tracker and kl_dnd_board, Outstanding from money_figures (4089). Nothing is stored. Undo: 4091_undo.sql
set local lock_timeout = '5s';
do $$ begin
  if exists (select 1 from public._functions_before where migration = 4091) then raise exception '4091 has already been run'; end if;
  if not exists (select 1 from public._functions_before where migration = 4090) then raise exception 'Run 4090 first'; end if;
end $$;
insert into public._functions_before (migration, signature, body) values (4091, '(done)', 'select 1');

create function public.report_figures() returns jsonb language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public._rates_admin(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  return jsonb_build_object('today', v_today, 'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (
    with inv as (
      select coalesce(i.ff_shipment_id, i.booking_id) bk, min(i.invoice_date) d from public.invoices i
       where i.tenant_id = v_t and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void')
         and (coalesce(i.status, '') <> 'Draft' or not coalesce(i.made_in_erp, false) and public.kl_tenant(v_t)) group by 1),
    late as (select coalesce(l.ff_shipment_id, l.booking_id) bk, sum(l.days) n from public.booking_timeline l where l.tenant_id = v_t and l.kind = 'delay' and l.days > 0 group by 1),
    st as materialized (select k.booking_id, (select min((z ->> 'on')::date) from jsonb_array_elements(k.steps) z where z ->> 'name' = 'Arrived') d from public._kl_stages(v_t) k where public.kl_tenant(v_t))
    -- the arrival: what the team entered as actual arrival, else the day the containers were discharged
    select s.id, s.booking_type = 'Import' imp, coalesce(s.pol_etd::date, s.etd::date) etd, coalesce(s.pod_eta::date, s.eta::date) eta,
           coalesce(s.dsr_actual_arrival::date, (select min(k.done_on) from public.ff_lifecycle_ticks k join public.lifecycle_steps p on p.id = k.step_id where k.ff_shipment_id = s.id and k.unticked_at is null and not k.skipped and p.code = case when s.booking_type = 'Import' then 'imp_discharged' else 'exp_arrived_fpod' end),
             (select min(c.discharged_on) from public.ff_containers c where c.ff_shipment_id = s.id)) ata,
           (select count(*) from public.ff_rollovers o where o.ff_shipment_id = s.id) rolls, late.n::int late, inv.d inv, (s.closed_at at time zone 'Asia/Kolkata')::date closed, s.free_days free
      from public.ff_shipments s left join inv on inv.bk = s.id left join late on late.bk = s.id
     where s.tenant_id = v_t and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled' and s.booking_type in ('Import', 'Export')
    union all
    select b.id, b.direction = 'Import', (b.etd at time zone 'Asia/Kolkata')::date, (b.eta at time zone 'Asia/Kolkata')::date, st.d,
           (select count(*) from public.kl_rollovers o where o.booking_id = b.id), late.n::int, inv.d, public._book_closed_on(b.id), b.free_days_dest
      from public.bookings b left join st on st.booking_id = b.id left join inv on inv.bk = b.id left join late on late.bk = b.id
     where b.tenant_id = v_t and public.kl_tenant(v_t) and b.module = 'nvocc' and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)) x), '[]'::jsonb));
end $f$;
revoke all on function public.report_figures() from public, anon, authenticated;
grant execute on function public.report_figures() to authenticated;
notify pgrst, 'reload schema';
