-- 0657 (W5): booking history. Same as 0625, but the money check is money_visible() (Admin now, the money tick later) instead of a role name. Not applied by DEV 25.
-- rks_booking_history_detail(p_ff): one row per change, written only by the server (audit_log, lifecycle ticks, document files,
-- agent rates audit), never edited. Columns: when, who, kind (Booking, Lifecycle, Documents, Rates), what, before, after.
-- Money: anyone but an Admin gets rate changes as "Changed rates · Admin only" with no figures.
-- DEV 24 merge fix: based on 0651 (keeps the HBL draft lines in the history); the only change from 0651 is v_money = money_visible().
create or replace function public.rks_booking_history_detail(p_ff uuid)
returns table (at timestamptz, who text, kind text, what text, before text, after text)
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_t uuid := public.auth_tenant_id();
  v_money boolean := public.money_visible(public.auth_tenant_id());
  labels constant jsonb := '{
    "booking_type":"Import / Export","mode":"Mode","customer_name":"Booking party","shipper":"Shipper","consignee":"Consignee","notify_party":"Notify party",
    "origin":"Port of receipt","port_of_loading":"POL","destination":"POD","fpod":"Final destination","terminal":"Terminal",
    "vessel_name":"Vessel","voyage_no":"Voyage","pol_eta":"POL ETA","pol_etd":"POL ETD","pod_eta":"POD ETA",
    "line_name":"Line","line_booking_no":"Line booking no.","agent_name":"Overseas agent","agent_booking_no":"Agent booking no.","mbl_no":"MBL no.","hbl_no":"HBL no.",
    "commodity":"Commodity","hs_code":"HS code","incoterm":"Incoterm","days_of_credit":"Days of credit","special_handling":"Special handling",
    "number_of_containers":"Number of containers","gross_weight_kg":"Gross weight (kg)","net_weight_kg":"Net weight (kg)","hazmat_status":"Hazardous","free_days":"Free days",
    "cha_name":"CHA","cfs_name":"CFS","packages":"Packages","customer_reference":"Customer reference"}'::jsonb;
begin
  if not public.can_read_ff() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t) then return; end if;
  return query
  select * from (
    select a.changed_at, coalesce((select p.name from public.profiles p where p.id = a.actor_id), 'System'), 'Booking'::text,
           case when a.action = 'INSERT' then 'Created the booking' else l.value #>> '{}' end,
           case when a.action = 'INSERT' then null else nullif(a.old_data ->> l.key, '') end,
           case when a.action = 'INSERT' then null else nullif(a.new_data ->> l.key, '') end
      from public.audit_log a
      left join lateral jsonb_each(labels) l on a.action <> 'INSERT' and a.old_data -> l.key is distinct from a.new_data -> l.key
     where a.table_name = 'ff_shipments' and a.record_id::text = p_ff::text and a.tenant_id = v_t
       and (a.action = 'INSERT' or l.key is not null)
    union all
    select t.ticked_at, coalesce(t.ticked_by_name, 'System'), 'Lifecycle', t.step_name, null, 'Done ' || to_char(t.done_on, 'DD-Mon-YYYY')
      from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.tenant_id = v_t
    union all
    select t.unticked_at, 'Someone', 'Lifecycle', t.step_name, 'Done ' || to_char(t.done_on, 'DD-Mon-YYYY'), 'Unticked'
      from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.tenant_id = v_t and t.unticked_at is not null
    union all
    select d.uploaded_at, coalesce(d.uploaded_by_name, 'System'), 'Documents', d.slot || ' version ' || d.version, null, d.file_name
      from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.tenant_id = v_t
    union all
    select d.deleted_at, coalesce(d.deleted_by_name, 'Admin'), 'Documents', d.slot || ' version ' || d.version, d.file_name, 'Deleted'
      from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.tenant_id = v_t and d.deleted_at is not null
    union all
    select r.sent_at, coalesce(r.sent_by_name, 'Staff'), 'Documents', 'HBL draft version ' || r.version || ' sent to customer portal', null, 'Waiting for customer'
      from public.ff_hbl_draft_reviews r where r.ff_shipment_id = p_ff and r.tenant_id = v_t
    union all
    select r.decided_at, coalesce(r.decided_by_name, 'Customer') || coalesce(' (' || r.decided_by_party || ', customer)', ' (customer)'), 'Documents',
           'HBL draft version ' || r.version || ' on customer portal', 'Waiting for customer',
           case when r.status = 'Approved' then 'Approved by customer' else 'Correction asked: ' || coalesce(r.correction, '') end
      from public.ff_hbl_draft_reviews r where r.ff_shipment_id = p_ff and r.tenant_id = v_t and r.decided_at is not null
    union all
    select r.withdrawn_at, coalesce(r.withdrawn_by_name, 'Staff'), 'Documents', 'HBL draft version ' || r.version || ' on customer portal', 'Waiting for customer', 'Taken back before the customer answered'
      from public.ff_hbl_draft_reviews r where r.ff_shipment_id = p_ff and r.tenant_id = v_t and r.withdrawn_at is not null
    union all
    select r.changed_at, coalesce((select p.name from public.profiles p where p.id = r.changed_by), 'System'), 'Rates',
           case when v_money then 'Rates ' || coalesce(r.container_type, '') || ': ' || r.field else 'Changed rates · Admin only' end,
           case when v_money then r.old_value end, case when v_money then r.new_value end
      from public.ff_agent_rates_audit r where r.ff_shipment_id = p_ff and r.tenant_id = v_t
  ) x order by 1 desc limit 500;
end $$;
revoke all on function public.rks_booking_history_detail(uuid) from public, anon;
grant execute on function public.rks_booking_history_detail(uuid) to authenticated;
