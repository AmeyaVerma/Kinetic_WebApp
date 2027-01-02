-- 0256 (RKS DSR D3: customer arrival sheets). APPLIED 7 Dec 2026 on Ameya's yes, run through execute_sql as one transaction (apply_migration crashes the connector); no migration-history entry. Written 7 Dec 2026.
-- Apply through execute_sql as ONE transaction (begin; ... commit;), like 0254/0255 (apply_migration crashes the connector).
-- Two read-only functions, separate from the DSR ones so the customer sheet can NEVER carry agent, CHA, money, remarks or internal dates:
--   dsr_sheet_customers()      names of customers that have at least one open import booking
--   dsr_customer_sheet(text)   that customer's open import shipments; the only keys returned are listed below
-- Open = no Empty drop-off (ticked "Empty returned" step, else the typed date). Test, deleted, child and On hold bookings are left out.
-- Staff roles only, RKS only. A new customer needs no set-up: it appears as soon as it has an open import booking.

create or replace function public.dsr_sheet_customers() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then
    raise exception 'Your role cannot open the DSR.' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(jsonb_agg(n order by n), '[]'::jsonb) into v_out from (
    select distinct s.customer_name n from public.ff_shipments s
    where s.tenant_id = v_t and s.booking_type = 'Import' and s.is_test = false and s.deleted_at is null and s.parent_id is null
      and coalesce(s.on_hold, false) = false and nullif(trim(s.customer_name), '') is not null
      and coalesce((select max(t.done_on) from public.ff_lifecycle_ticks t where t.ff_shipment_id = s.id and t.unticked_at is null and lower(t.step_name) in ('empty returned', 'empty container returned')), s.dsr_empty_dropoff) is null
  ) x;
  return v_out;
end $$;
revoke all on function public.dsr_sheet_customers() from public, anon;
grant execute on function public.dsr_sheet_customers() to authenticated;

create or replace function public.dsr_customer_sheet(p_customer text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then
    raise exception 'Your role cannot open the DSR.' using errcode = 'insufficient_privilege';
  end if;
  -- Keys returned: booking_no, hbl_no, mbl_no, containers, shipper, pol, pod, fpod, line, vessel, etd_pol, eta_nhava_sheva, sector. Nothing else.
  select coalesce(jsonb_agg(r.j order by r.sector, r.eta nulls last, r.bno), '[]'::jsonb) into v_out from (
    select x.sector, x.eta, x.bno, jsonb_build_object(
      'booking_no', x.bno, 'hbl_no', x.hbl_no, 'mbl_no', x.mbl_no, 'containers', x.cnt,
      'shipper', x.shipper, 'pol', x.pol, 'pod', x.pod, 'fpod', x.fpod, 'line', x.line, 'vessel', x.vessel,
      'etd_pol', x.etd, 'eta_nhava_sheva', x.eta, 'sector', x.sector) as j
    from (
      select s.hbl_no, s.mbl_no, s.shipper, s.port_of_loading pol, s.destination pod, s.fpod, s.line_name line, s.vessel_name vessel, s.pol_etd etd, s.pod_eta eta,
        coalesce(s.line_booking_no, s.agent_booking_no) bno,
        coalesce(nullif(substring(s.number_of_containers from '^[[:space:]]*([0-9]+)')::int, 0), (select count(*)::int from public.ff_containers c where c.ff_shipment_id = s.id), 0) cnt,
        upper(replace(replace(coalesce(p.country, ''), 'Türkiye', 'Turkey'), 'Turkiye', 'Turkey')) sector,
        coalesce((select max(t.done_on) from public.ff_lifecycle_ticks t where t.ff_shipment_id = s.id and t.unticked_at is null and lower(t.step_name) in ('empty returned', 'empty container returned')), s.dsr_empty_dropoff) dropoff
      from public.ff_shipments s
      left join public.sea_ports p on p.id = coalesce(s.port_of_loading_id, (select p2.id from public.sea_ports p2 where lower(p2.name) = lower(s.port_of_loading) order by p2.created_at limit 1))
      where s.tenant_id = v_t and s.booking_type = 'Import' and s.is_test = false and s.deleted_at is null and s.parent_id is null
        and coalesce(s.on_hold, false) = false and s.customer_name = p_customer
    ) x where x.dropoff is null
  ) r;
  return v_out;
end $$;
revoke all on function public.dsr_customer_sheet(text) from public, anon;
grant execute on function public.dsr_customer_sheet(text) to authenticated;
