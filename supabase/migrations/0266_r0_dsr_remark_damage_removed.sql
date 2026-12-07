-- 0266 (R0, 8 Dec 2026): the DSR remark and the damage charges / damage note are removed completely (Siddharth's decision, spec section 19).
-- Order matters: 1) copy the old values into a hidden Admin-only archive, 2) rebuild the two DSR functions without them, 3) only then drop the columns.
-- Nothing is deleted without being archived first: the check at the end of step 1 stops the whole transaction if any value was not copied.
begin;

-- 1. The archive: Admin only, never shown on any screen, never read by any function. One row per booking that had a value.
create table if not exists public.ff_dsr_archive (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  dsr_remark text,
  damage_amount numeric(14,2),
  damage_currency text,
  damage_note text,
  archived_at timestamptz not null default now(),
  archived_by text not null default 'R0 migration 0266',
  unique (ff_shipment_id)
);
alter table public.ff_dsr_archive enable row level security;
create policy "admin read dsr archive" on public.ff_dsr_archive for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
revoke all on public.ff_dsr_archive from anon, authenticated;
grant select on public.ff_dsr_archive to authenticated;

insert into public.ff_dsr_archive (tenant_id, ff_shipment_id, dsr_remark, damage_amount, damage_currency, damage_note)
select s.tenant_id, s.id,
       nullif(btrim(s.dsr_remark), ''),
       f.damage_amount, case when f.damage_amount is not null then f.damage_currency end, nullif(btrim(f.damage_note), '')
from public.ff_shipments s
left join public.ff_dsr_finance f on f.ff_shipment_id = s.id
where coalesce(btrim(s.dsr_remark), '') <> '' or f.damage_amount is not null or coalesce(btrim(f.damage_note), '') <> ''
on conflict (ff_shipment_id) do nothing;

-- Every old value must now be in the archive, or nothing below runs.
do $$
declare v_lost int;
begin
  select count(*) into v_lost
  from public.ff_shipments s
  left join public.ff_dsr_finance f on f.ff_shipment_id = s.id
  where (coalesce(btrim(s.dsr_remark), '') <> '' or f.damage_amount is not null or coalesce(btrim(f.damage_note), '') <> '')
    and not exists (select 1 from public.ff_dsr_archive a where a.ff_shipment_id = s.id
                     and a.dsr_remark is not distinct from nullif(btrim(s.dsr_remark), '')
                     and a.damage_amount is not distinct from f.damage_amount
                     and a.damage_note is not distinct from nullif(btrim(f.damage_note), ''));
  if v_lost > 0 then raise exception 'Archive incomplete: % booking(s) not copied. Nothing was changed.', v_lost; end if;
end $$;

-- 2. The DSR functions without remark and damage_charges (everything else unchanged).
CREATE OR REPLACE FUNCTION public.dsr_import_rows()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                      when coalesce(tk.arrival, s.dsr_actual_arrival) is not null then 'Arrived' else 'Open' end
      ) || case when v_fin then jsonb_build_object(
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
end $function$;

CREATE OR REPLACE FUNCTION public.dsr_export_rows()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then
    raise exception 'Your role cannot open the DSR.' using errcode = 'insufficient_privilege';
  end if;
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
        'stage', case when coalesce(s.lc_closed, false) then 'Closed' when s.dsr_on_board is not null then 'Sailed' else 'Open' end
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
end $function$;

revoke all on function public.dsr_import_rows() from public, anon;
revoke all on function public.dsr_export_rows() from public, anon;
grant execute on function public.dsr_import_rows() to authenticated, service_role;
grant execute on function public.dsr_export_rows() to authenticated, service_role;

-- 3. The values now live only in the archive. Drop the columns.
alter table public.ff_shipments drop column if exists dsr_remark;
alter table public.ff_dsr_finance drop column if exists damage_amount, drop column if exists damage_currency, drop column if exists damage_note;

commit;
