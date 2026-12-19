-- 0255 (RKS DSR D2: Import DSR and Export DSR data). APPLIED 7 Dec 2026 on Ameya's yes, run through execute_sql as one transaction (apply_migration crashes the connector); no migration-history entry. Written 7 Dec 2026.
-- Apply through execute_sql as ONE transaction (begin; ... commit;) because apply_migration crashed the connector for DEV 6 on 0254; it then has no migration-history entry.
-- Two read-only server functions. The DSR is the bookings shown as a report: nothing is stored here, nothing can be typed into it.
--   * RKS company only, staff roles only (customers, agents, HR and M&R get an error).
--   * Test bookings, child bookings, deleted bookings are left out. Exports leave out On hold (cancelled) bookings.
--   * The Finance block and Damage charges are added to each row ONLY when auth_role() is admin or finance. For everyone else the keys do not exist in the response.
--   * One source per date: coalesce(ticked lifecycle step date, typed dsr_* field).
--   * Sector = upper-cased country of the POL (Turkiye -> TURKEY). Never stored.

create or replace function public.dsr_import_rows() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_fin boolean; v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then
    raise exception 'Your role cannot open the DSR.' using errcode = 'insufficient_privilege';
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
        'pol', s.port_of_loading, 'pod', s.destination,
        'eta_nhava_sheva', s.pod_eta,
        'sector', upper(replace(replace(coalesce(p.country, ''), 'Türkiye', 'Turkey'), 'Turkiye', 'Turkey')),
        'fpod', s.fpod, 'line', s.line_name, 'agent', s.agent_name, 'cha', s.cha_name, 'consignee', s.consignee,
        'vessel', s.vessel_name, 'agent_booking_no', s.agent_booking_no, 'line_booking_no', s.line_booking_no,
        'hbl_no', s.hbl_no, 'mbl_no', s.mbl_no,
        'booking_request_sent', s.dsr_booking_request_sent, 'booking_confirmed', s.dsr_booking_confirmed,
        'si_draft', s.dsr_si_draft, 'si_confirmed', s.dsr_si_confirmed, 'blfinal_confirmed', s.dsr_blfinal_confirmed,
        'on_board', s.dsr_on_board, 'etd_pol', s.pol_etd,
        'actual_arrival', coalesce(tk.arrival, s.dsr_actual_arrival),
        'cfs', s.cfs_name, 'cfs_nomination', coalesce(tk.cfs_nom, s.dsr_cfs_nomination),
        'odex', s.dsr_odex, 'port_out', s.dsr_port_out,
        'empty_dropoff', coalesce(tk.empty_ret, s.dsr_empty_dropoff),
        'stage', case when coalesce(tk.empty_ret, s.dsr_empty_dropoff) is not null then 'Closed'
                      when coalesce(tk.arrival, s.dsr_actual_arrival) is not null then 'Arrived' else 'Open' end,
        'remark', s.dsr_remark
      ) || case when v_fin then jsonb_build_object(
        'damage_charges', f.damage_amount,
        'line_freight_invoice_received', f.line_freight_invoice_received,
        'local_line_invoice_received', f.local_line_invoice_received,
        'our_invoice_ocean_freight', inv.ocean_date, 'our_invoice_local_charges', inv.local_date,
        'payment_received_amount', inv.paid_amount, 'payment_date', inv.paid_date, 'tds_amount', inv.tds_amount
      ) else '{}'::jsonb end) as j
    from public.ff_shipments s
    left join public.sea_ports p on p.id = coalesce(s.port_of_loading_id, (select p2.id from public.sea_ports p2 where lower(p2.name) = lower(s.port_of_loading) order by p2.created_at limit 1))
    left join lateral (
      select count(*)::int cnt, jsonb_agg(c.container_no order by c.created_at) filter (where nullif(trim(c.container_no), '') is not null) nos
        from public.ff_containers c where c.ff_shipment_id = s.id
    ) cn on true
    left join lateral (
      select max(t.done_on) filter (where lower(t.step_name) = 'vessel arrived') arrival,
             max(t.done_on) filter (where lower(t.step_name) = 'job order sent') cfs_nom,
             max(t.done_on) filter (where lower(t.step_name) in ('empty returned', 'empty container returned')) empty_ret
        from public.ff_lifecycle_ticks t where t.ff_shipment_id = s.id and t.unticked_at is null
    ) tk on true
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
end $$;
revoke all on function public.dsr_import_rows() from public, anon;
grant execute on function public.dsr_import_rows() to authenticated;

create or replace function public.dsr_export_rows() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then
    raise exception 'Your role cannot open the DSR.' using errcode = 'insufficient_privilege';
  end if;
  -- The Export DSR has no Finance block or Damage charges, so Admin and others get the same keys.
  select coalesce(jsonb_agg(r.j order by r.sort_etd nulls last, r.sort_ref), '[]'::jsonb) into v_out from (
    select s.pol_etd as sort_etd, s.ref as sort_ref,
      jsonb_build_object(
        'id', s.id, 'ref', s.ref, 'booking_no', coalesce(s.line_booking_no, s.agent_booking_no),
        'customer', s.customer_name,
        'booking_request_sent', s.dsr_booking_request_sent, 'booking_confirmation_received', s.dsr_booking_confirmed,
        'empty_pickup', coalesce(tk.empty_pick, s.dsr_empty_pickup),
        'containers', coalesce(nullif(substring(s.number_of_containers from '^[[:space:]]*([0-9]+)')::int, 0), cn.cnt, 0),
        'container_nos', coalesce(cn.nos, '[]'::jsonb),
        'vessel', s.vessel_name, 'pol', s.port_of_loading, 'pod', s.destination, 'fpod', s.fpod,
        'sob', s.dsr_on_board, 'pol_etd', s.pol_etd, 'pod_eta', s.pod_eta, 'fpod_eta', s.fpod_eta,
        'line', s.line_name, 'agent_co_loader', s.co_loader,
        'shipper', s.shipper, 'consignee', s.consignee,
        'si_draft', s.dsr_si_draft, 'si_confirmation', s.dsr_si_confirmed, 'documents_received', s.dsr_docs_received,
        'bl_draft', s.dsr_bl_draft, 'bl_confirm', s.dsr_bl_confirm,
        'stage', case when coalesce(s.lc_closed, false) then 'Closed' when s.dsr_on_board is not null then 'Sailed' else 'Open' end,
        'remark', s.dsr_remark
      ) as j
    from public.ff_shipments s
    left join lateral (
      select count(*)::int cnt, jsonb_agg(c.container_no order by c.created_at) filter (where nullif(trim(c.container_no), '') is not null) nos
        from public.ff_containers c where c.ff_shipment_id = s.id
    ) cn on true
    left join lateral (
      select max(t.done_on) filter (where lower(t.step_name) = 'empty container picked up') empty_pick
        from public.ff_lifecycle_ticks t where t.ff_shipment_id = s.id and t.unticked_at is null
    ) tk on true
    where s.tenant_id = v_t and s.booking_type = 'Export' and s.is_test = false and s.deleted_at is null and s.parent_id is null and coalesce(s.on_hold, false) = false
  ) r;
  return v_out;
end $$;
revoke all on function public.dsr_export_rows() from public, anon;
grant execute on function public.dsr_export_rows() to authenticated;
