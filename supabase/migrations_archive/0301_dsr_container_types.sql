-- 0301: the Import DSR and the customer arrival sheets also send the container TYPES, so the screen and the downloads can show
-- "8 × 40'RF, 8 × 20'GP" instead of a bare count. Read-only change to two existing functions: same gates, same rows, same totals.
-- Added keys per row: container_types ([{t, n}] from the typed container rows), size_of_container, container_type (the booking's own fields).
-- Nothing is guessed: a booking with no type stored sends an empty list and the screen says "(type not set)".

create or replace function public.dsr_import_rows()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_fin boolean; v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or not public.acc_gate('dsr.import.view', v_role in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management')) then raise exception 'You do not have access to the DSR. Ask an Admin to tick it.' using errcode = 'insufficient_privilege';
  end if;
  v_fin := v_role in ('admin', 'finance');

  select coalesce(jsonb_agg(r.j order by r.sort_eta nulls last, r.sort_ref), '[]'::jsonb) into v_out from (
    select
      coalesce(s.pod_eta, s.pol_etd) as sort_eta, s.ref as sort_ref,
      (jsonb_build_object(
        'id', s.id, 'ref', s.ref,
        'customer', s.customer_name, 'shipper', s.shipper,
        'containers', coalesce(nullif(substring(s.number_of_containers from '^[[:space:]]*([0-9]+)')::int, 0), cn.cnt, 0),
        'container_nos', coalesce(cn.nos, '[]'::jsonb),
        'container_types', coalesce(cn.types, '[]'::jsonb), 'size_of_container', s.size_of_container, 'container_type', s.container_type,
        'pol', s.port_of_loading, 'pod', s.destination,
        'eta_nhava_sheva', s.pod_eta,
        'sector', upper(replace(replace(coalesce(p.country, ''), 'Türkiye', 'Turkey'), 'Turkiye', 'Turkey')),
        'fpod', s.fpod, 'line', s.line_name, 'agent', s.agent_name, 'cha', s.cha_name, 'consignee', s.consignee,
        'vessel', s.vessel_name, 'agent_booking_no', s.agent_booking_no, 'line_booking_no', s.line_booking_no,
        'hbl_no', s.hbl_no, 'mbl_no', s.mbl_no,
        'booking_request_sent', (sd.m->>'imp_request')::date, 'booking_confirmed', (sd.m->>'imp_booking_confirmed')::date,
        'si_draft', (sd.m->>'imp_si_draft')::date, 'si_confirmed', (sd.m->>'imp_si_confirmed')::date, 'blfinal_confirmed', (sd.m->>'imp_bl_confirm')::date,
        'on_board', (sd.m->>'imp_on_board')::date, 'etd_pol', s.pol_etd,
        'actual_arrival', (sd.m->>'imp_discharged')::date,
        'cfs', s.cfs_name, 'cfs_nomination', (sd.m->>'imp_job_order')::date,
        'odex', (sd.m->>'imp_odex')::date, 'port_out', (sd.m->>'imp_port_out')::date,
        'empty_dropoff', (sd.m->>'imp_empty_drop')::date,
        'stage', case when (sd.m->>'imp_empty_drop') is not null then 'Closed'
                      when (sd.m->>'imp_discharged') is not null then 'Arrived' else 'Open' end
      ) || case when v_fin then jsonb_build_object(
        'line_freight_invoice_received', coalesce((sd.m->>'imp_line_freight_inv')::date, f.line_freight_invoice_received),
        'local_line_invoice_received', coalesce((sd.m->>'imp_line_local_inv')::date, f.local_line_invoice_received),
        'our_invoice_ocean_freight', inv.ocean_date, 'our_invoice_local_charges', inv.local_date,
        'payment_received_amount', inv.paid_amount, 'payment_date', inv.paid_date, 'tds_amount', inv.tds_amount
      ) else '{}'::jsonb end) as j
    from public.ff_shipments s
    left join public.sea_ports p on p.id = coalesce(s.port_of_loading_id, (select p2.id from public.sea_ports p2 where lower(p2.name) = lower(s.port_of_loading) order by p2.created_at limit 1))
    left join lateral (
      select count(*)::int cnt, jsonb_agg(c.container_no order by c.created_at) filter (where nullif(trim(c.container_no), '') is not null) nos,
        (select coalesce(jsonb_agg(jsonb_build_object('t', g.t, 'n', g.n) order by g.n desc, g.t), '[]'::jsonb)
           from (select trim(c2.size_type) t, count(*)::int n from public.ff_containers c2 where c2.ff_shipment_id = s.id and nullif(trim(c2.size_type), '') is not null group by 1) g) types
        from public.ff_containers c where c.ff_shipment_id = s.id
    ) cn on true
    left join lateral (select coalesce(jsonb_object_agg(e.step_code, e.eff) filter (where e.eff is not null), '{}'::jsonb) m from public.ff_step_eff(s.id) e) sd on true
    left join public.ff_dsr_finance f on v_fin and f.ff_shipment_id = s.id
    left join lateral (
      select
        min(i.invoice_date) filter (where exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ilike '%freight%')) ocean_date,
        min(i.invoice_date) filter (where exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars not ilike '%freight%')) local_date,
        (select sum(r.amount) from public.invoice_receipts r where r.voided_at is null and r.invoice_id in (select i2.id from public.invoices i2 where i2.ff_shipment_id = s.id and i2.deleted_at is null and i2.cancelled_at is null and i2.is_test = false)) paid_amount,
        (select max(r.received_on) from public.invoice_receipts r where r.voided_at is null and r.invoice_id in (select i2.id from public.invoices i2 where i2.ff_shipment_id = s.id and i2.deleted_at is null and i2.cancelled_at is null and i2.is_test = false)) paid_date,
        (select sum(r.tds_amount) from public.invoice_receipts r where r.voided_at is null and r.invoice_id in (select i2.id from public.invoices i2 where i2.ff_shipment_id = s.id and i2.deleted_at is null and i2.cancelled_at is null and i2.is_test = false)) tds_amount
      from public.invoices i
      where v_fin and i.ff_shipment_id = s.id and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and i.is_test = false
    ) inv on true
    where s.tenant_id = v_t and s.booking_type = 'Import' and s.is_test = false and s.deleted_at is null and s.parent_id is null
  ) r;
  return v_out;
end $function$;

create or replace function public.dsr_customer_sheet(p_customer text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or not public.acc_gate('dsr.sheets.view', v_role in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management')) then raise exception 'You do not have access to the arrival sheets. Ask an Admin to tick it.' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(jsonb_agg(r.j order by r.sector, r.eta nulls last, r.bno), '[]'::jsonb) into v_out from (
    select x.sector, x.eta, x.bno, jsonb_build_object(
      'booking_no', x.bno, 'hbl_no', x.hbl_no, 'mbl_no', x.mbl_no, 'containers', x.cnt,
      'container_types', x.ctypes, 'size_of_container', x.soc, 'container_type', x.ct,
      'shipper', x.shipper, 'pol', x.pol, 'pod', x.pod, 'fpod', x.fpod, 'line', x.line, 'vessel', x.vessel,
      'etd_pol', x.etd, 'eta_nhava_sheva', x.eta, 'sector', x.sector) as j
    from (
      select s.hbl_no, s.mbl_no, s.shipper, s.port_of_loading pol, s.destination pod, s.fpod, s.line_name line, s.vessel_name vessel, s.pol_etd etd, s.pod_eta eta,
        coalesce(s.line_booking_no, s.agent_booking_no) bno,
        coalesce(nullif(substring(s.number_of_containers from '^[[:space:]]*([0-9]+)')::int, 0), (select count(*)::int from public.ff_containers c where c.ff_shipment_id = s.id), 0) cnt,
        (select coalesce(jsonb_agg(jsonb_build_object('t', g.t, 'n', g.n) order by g.n desc, g.t), '[]'::jsonb)
           from (select trim(c2.size_type) t, count(*)::int n from public.ff_containers c2 where c2.ff_shipment_id = s.id and nullif(trim(c2.size_type), '') is not null group by 1) g) ctypes,
        s.size_of_container soc, s.container_type ct,
        upper(replace(replace(coalesce(p.country, ''), 'Türkiye', 'Turkey'), 'Turkiye', 'Turkey')) sector,
        (select e.eff from public.ff_step_eff(s.id) e where e.step_code = 'imp_empty_drop') dropoff
      from public.ff_shipments s
      left join public.sea_ports p on p.id = coalesce(s.port_of_loading_id, (select p2.id from public.sea_ports p2 where lower(p2.name) = lower(s.port_of_loading) order by p2.created_at limit 1))
      where s.tenant_id = v_t and s.booking_type = 'Import' and s.is_test = false and s.deleted_at is null and s.parent_id is null
        and coalesce(s.on_hold, false) = false and s.customer_name = p_customer
    ) x where x.dropoff is null
  ) r;
  return v_out;
end $function$;
