-- Undo 3391
CREATE OR REPLACE FUNCTION public.rks_booking_history_detail(p_ff uuid)
 RETURNS TABLE(at timestamp with time zone, who text, kind text, what text, before text, after text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    select t.unticked_at, /* m6 untick who */
           coalesce((select p.name from public.profiles p where p.id = t.unticked_by)
                    || coalesce(' · ' || nullif(t.unticked_by_name, (select p.name from public.profiles p where p.id = t.unticked_by)), ''),
                    t.unticked_by_name, 'Someone'),
           'Lifecycle', t.step_name, 'Done ' || to_char(t.done_on, 'DD-Mon-YYYY'),
           'Unticked' || coalesce(': ' || nullif(btrim(t.untick_reason), ''), '')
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
end $function$
;
CREATE OR REPLACE FUNCTION public.rks_booking_people(p_ff uuid)
 RETURNS TABLE(user_id uuid, name text, role text, why text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_owner uuid; v_created_by uuid;
begin
  if public.auth_role() in ('customer', 'agent') then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  select f.created_by into v_created_by from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t;
  if not found then return; end if;
  select a.actor_id into v_owner from public.audit_log a
   where a.table_name = 'ff_shipments' and a.record_id::text = p_ff::text and a.tenant_id = v_t and a.action = 'INSERT'
   order by a.changed_at limit 1;
  v_owner := coalesce(v_owner, v_created_by);
  return query
  with acts (uid, k, at) as (
    select v_owner, 1, null::timestamptz where v_owner is not null
    union all
    select a.actor_id, 2, a.changed_at from public.audit_log a
     where a.tenant_id = v_t and a.table_name = 'ff_shipments' and a.record_id::text = p_ff::text and a.action <> 'INSERT'
    union all
    select t.ticked_by, 3, t.ticked_at from public.ff_lifecycle_ticks t where t.tenant_id = v_t and t.ff_shipment_id = p_ff
    union all
    select t.unticked_by, 3, t.unticked_at from public.ff_lifecycle_ticks t where t.tenant_id = v_t and t.ff_shipment_id = p_ff and t.unticked_at is not null
    union all
    select a.actor_id, 4, a.changed_at from public.audit_log a
     where a.tenant_id = v_t and a.table_name = 'ff_containers'
       and a.record_id::text in (select c.id::text from public.ff_containers c where c.ff_shipment_id = p_ff)
    union all
    select d.uploaded_by, 5, d.uploaded_at from public.ff_doc_files d where d.tenant_id = v_t and d.ff_shipment_id = p_ff
    union all
    select d.deleted_by, 5, d.deleted_at from public.ff_doc_files d where d.tenant_id = v_t and d.ff_shipment_id = p_ff and d.deleted_at is not null
    union all
    select r.sent_by, 5, r.sent_at from public.ff_hbl_draft_reviews r where r.tenant_id = v_t and r.ff_shipment_id = p_ff
    union all
    select c.author_id, 6, c.created_at from public.record_comments c where c.tenant_id = v_t and c.table_name = 'ff_shipments' and c.record_id = p_ff
    union all
    select w.assignee, 7, w.created_at from public.work_items w where w.tenant_id = v_t and w.ff_shipment_id = p_ff
    union all
    select w.created_by, 7, w.created_at from public.work_items w where w.tenant_id = v_t and w.ff_shipment_id = p_ff
    union all
    select case when i.created_by ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then i.created_by::uuid end, 8, i.created_at
      from public.invoices i where i.tenant_id = v_t and i.ff_shipment_id = p_ff and i.deleted_at is null
    union all
    select m.user_id, 9, null::timestamptz from public.memberships m join public.profiles p on p.id = m.user_id
     where m.tenant_id = v_t and m.role = 'finance' and p.status = 'Active'
  ),
  per as (
    select a.uid, max(a.at) as last_at, bool_or(a.k = 1) as is_owner, bool_and(a.k = 9) as only_accounts,
           string_agg(distinct a.k::text, ',' order by a.k::text) as ks
      from acts a where a.uid is not null group by a.uid
  )
  select p.id, coalesce(p.name, p.email), m.role,
         (select string_agg(w.word, ' · ' order by w.k)
            from unnest(string_to_array(per.ks, ',')::int[]) k(k)
            join (values (1, 'Owner'), (2, 'Edited'), (3, 'Lifecycle'), (4, 'Containers'), (5, 'Documents'), (6, 'Comments'),
                         (7, 'Work'), (8, 'Invoices'), (9, 'Accounts')) w(k, word) on w.k = k.k)
    from per join public.profiles p on p.id = per.uid
    join public.memberships m on m.user_id = per.uid and m.tenant_id = v_t and m.role not in ('customer', 'agent')
   order by per.is_owner desc, per.only_accounts, per.last_at desc nulls last, 2;
end $function$
;
drop function if exists public.rks_activity(date, date, uuid, text, text, boolean, timestamptz, integer);
drop function if exists public.people_names(uuid[]);
drop function if exists public._ff_history_lines(uuid, uuid);
drop function if exists public._ff_booking_changes(text, jsonb, jsonb);
drop function if exists public._ff_container_changes(jsonb, jsonb);
drop function if exists public._ff_field_labels();
drop function if exists public._ff_container_labels();
drop index if exists public.audit_log_container_booking_idx;
