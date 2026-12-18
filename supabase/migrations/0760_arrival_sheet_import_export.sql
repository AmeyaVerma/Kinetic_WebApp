-- 0760 (12 Dec manual test, change 12): the customer arrival sheet for Import AND Export. NOT APPLIED by DEV 25 (needs Ameya's yes; rolled-back proof in 0760_proof.sql).
-- Two new read-only functions next to the old ones (dsr_sheet_customers / dsr_customer_sheet stay as they are for anything still using them).
--   Import: as before (open imports: no empty-drop yet, not on hold), grouped by the POL country.
--   Export: open exports (not closed, not on hold), grouped by the POD country.
-- Same access rule (dsr.sheets.view) and same columns; nothing money or internal is returned. The date column is pod_eta for both ('ETA at POD').
create or replace function public.dsr_arrival_customers(p_type text default 'Import') returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_out jsonb;
begin
  if v_t is null or not public.ff_rules_tenant(v_t) then raise exception 'The DSR is not available for this company.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or not public.acc_gate('dsr.sheets.view', false) then raise exception 'You do not have access to the arrival sheets. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  if p_type not in ('Import', 'Export') then raise exception 'Type must be Import or Export.'; end if;
  select coalesce(jsonb_agg(n order by n), '[]'::jsonb) into v_out from (
    select distinct s.customer_name n from public.ff_shipments s
    where s.tenant_id = v_t and s.booking_type = p_type and s.is_test = false and s.deleted_at is null and s.parent_id is null
      and coalesce(s.on_hold, false) = false and nullif(trim(s.customer_name), '') is not null
      and (case when p_type = 'Import' then (select e.eff from public.ff_step_eff(s.id) e where e.step_code = 'imp_empty_drop') is null else not coalesce(s.lc_closed, false) end)
  ) x;
  return v_out;
end $$;

create or replace function public.dsr_arrival_sheet(p_customer text, p_type text default 'Import') returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_out jsonb;
begin
  if v_t is null or not public.ff_rules_tenant(v_t) then raise exception 'The DSR is not available for this company.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or not public.acc_gate('dsr.sheets.view', false) then raise exception 'You do not have access to the arrival sheets. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  if p_type not in ('Import', 'Export') then raise exception 'Type must be Import or Export.'; end if;
  select coalesce(jsonb_agg(r.j order by r.sector, r.bno), '[]'::jsonb) into v_out from (
    select x.sector, x.bno, jsonb_build_object(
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
        case when p_type = 'Import'
          then upper(replace(replace(coalesce(pl.country, ''), 'Türkiye', 'Turkey'), 'Turkiye', 'Turkey'))
          else upper(replace(replace(coalesce(pd.country, ''), 'Türkiye', 'Turkey'), 'Turkiye', 'Turkey')) end sector,
        case when p_type = 'Import' then (select e.eff from public.ff_step_eff(s.id) e where e.step_code = 'imp_empty_drop') else null end dropoff
      from public.ff_shipments s
      left join public.sea_ports pl on pl.id = coalesce(s.port_of_loading_id, (select p2.id from public.sea_ports p2 where lower(p2.name) = lower(s.port_of_loading) order by p2.created_at limit 1))
      left join public.sea_ports pd on pd.id = coalesce(s.destination_port_id, (select p3.id from public.sea_ports p3 where lower(p3.name) = lower(s.destination) order by p3.created_at limit 1))
      where s.tenant_id = v_t and s.booking_type = p_type and s.is_test = false and s.deleted_at is null and s.parent_id is null
        and coalesce(s.on_hold, false) = false and s.customer_name = p_customer
        and (p_type = 'Import' or not coalesce(s.lc_closed, false))
    ) x where x.dropoff is null
  ) r;
  return v_out;
end $$;
revoke all on function public.dsr_arrival_customers(text), public.dsr_arrival_sheet(text, text) from public, anon;
grant execute on function public.dsr_arrival_customers(text), public.dsr_arrival_sheet(text, text) to authenticated;
