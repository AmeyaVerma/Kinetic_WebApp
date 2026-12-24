-- 3391 (RKS audit F67, F66). (1) A booking's History also says: hold, resume, closed, reopened, cancelled, test mark, DO validity, MBL and HBL dates, freight terms, package type,
-- IGM, FPOD ETA, volume, cut-off, arrival, and every container change (added, removed, number, seal, weight, dates). The ERP's own rewrites of weights and packages are left out,
-- FPOD carries its own name, and "People on this booking" no longer says Edited for somebody whose work elsewhere only made the ERP update the booking.
-- (2) rks_activity: one list for the admins of who changed what, from what to what, with the booking or invoice it is on. (3) people_names: the names behind the ids on the
-- history, error log and device screens; the people table shows an admin only those whose home company is the open one.
create index if not exists audit_log_container_booking_idx on public.audit_log ((coalesce(new_data, old_data) ->> 'ff_shipment_id')) where table_name = 'ff_containers';

create or replace function public._ff_field_labels() returns jsonb language sql immutable set search_path to 'public' as $$ select '{
  "booking_type":"Import / Export","mode":"Mode","customer_name":"Booking party","shipper":"Shipper","consignee":"Consignee","notify_party":"Notify party",
  "origin":"Port of receipt","port_of_loading":"POL","destination":"POD","fpod":"FPOD (final port)","terminal":"Terminal",
  "vessel_name":"Vessel","voyage_no":"Voyage","pol_eta":"POL ETA","pol_etd":"POL ETD","pod_eta":"POD ETA","fpod_eta":"FPOD ETA","planned_cy_cutoff":"Gate-in cut-off",
  "line_name":"Line","line_booking_no":"Line booking no.","agent_name":"Overseas agent","agent_booking_no":"Agent booking no.",
  "mbl_no":"MBL no.","mbl_date":"MBL date","hbl_no":"HBL no.","hbl_date":"HBL date","hbl_freight_terms":"HBL freight terms","mbl_freight_terms":"MBL freight terms","do_valid_upto":"DO valid up to",
  "commodity":"Commodity","hs_code":"HS code","incoterm":"Incoterm","days_of_credit":"Days of credit","special_handling":"Special handling",
  "number_of_containers":"Number of containers","packages":"Packages","package_type":"Package type","gross_weight_kg":"Gross weight (kg)","net_weight_kg":"Net weight (kg)","volume_m3":"Volume (cbm)",
  "chargeable_weight_kg":"Chargeable weight (kg)","hazmat_status":"Hazardous","free_days":"Free days","cha_name":"CHA","cfs_name":"CFS","customer_reference":"Customer reference",
  "igm_no":"IGM no.","igm_date":"IGM date","igm_item_no":"IGM item no.","dsr_booking_request_sent":"Booking request sent","dsr_on_board":"On board date","dsr_actual_arrival":"Arrival date","dsr_port_out":"Port out date",
  "dsr_si_confirmed":"SI confirmed on","dsr_docs_received":"Documents received on","co_loader":"Co-loader","airline":"Airline","flight_no":"Flight number","awb_no":"AWB number","customer_sheet_remark":"Remark on the customer sheet"}'::jsonb $$;
create or replace function public._ff_container_labels() returns jsonb language sql immutable set search_path to 'public' as $$ select '{
  "container_no":"number","size_type":"type","seal_no":"seal no.","custom_seal_no":"customs seal no.","packages":"packages","gross_weight_kg":"gross weight (kg)","net_weight_kg":"net weight (kg)","tare_kg":"tare (kg)",
  "discharged_on":"discharged","port_in_on":"port in","port_out_on":"port out","cfs_in_on":"CFS in","cfs_out_on":"CFS out","fpod_in_on":"FPOD in","fpod_out_on":"FPOD out","empty_dropoff_on":"empty returned","empty_return_on":"empty returned",
  "empty_pickup_on":"empty picked up","picked_up_on":"picked up","stuffed_on":"stuffed","gate_in_on":"gate in","sailed_on":"sailed","return_by":"last day to return","damage":"damage","depot_remark":"depot remark","return_depot":"return depot","transporter":"transporter"}'::jsonb $$;

-- What one saved change of a booking says, in plain words. Empty when only the ERP's own fields moved. p_auto: nobody was signed in, so the ERP did it.
create or replace function public._ff_booking_changes(p_action text, o jsonb, n jsonb) returns table (key text, what text, before text, after text) language plpgsql stable set search_path to 'public' as $$
declare k text; l text; days constant text[] := array['pol_eta', 'pol_etd', 'pod_eta', 'planned_cy_cutoff']; b text; a text;
begin
  if p_action = 'INSERT' then return query select 'new'::text, 'Created the booking'::text, null::text, null::text; return; end if;
  if p_action = 'BOOKING_CLOSED' then return query select 'closed'::text, 'Closed the booking'::text, null::text, nullif(btrim(coalesce(n ->> 'note', '')), ''); return; end if;
  if p_action in ('BOOKING_REOPENED', 'BOOKING_UNLOCKED') then return query select 'reopened'::text, 'Reopened the booking'::text, null::text, nullif(btrim(coalesce(n ->> 'reason', '') || coalesce(' (for ' || nullif(n ->> 'hours', '') || ' hours)', '')), ''); return; end if;
  if p_action in ('BOOKING_RECLOSED', 'BOOKING_RELOCKED') then return query select 'closed'::text, 'Closed the booking again'::text, null::text, nullif(btrim(coalesce(n ->> 'note', '')), ''); return; end if;
  if p_action <> 'UPDATE' then return; end if;
  o := o || '{}'::jsonb; n := n || '{}'::jsonb; -- unpacked once, not for every field
  if o - array['version', 'lc_done', 'lc_total', 'lc_next', 'lc_stage', 'lc_last_step', 'lc_last_date', 'lc_last_at', 'lc_last_by'] = n - array['version', 'lc_done', 'lc_total', 'lc_next', 'lc_stage', 'lc_last_step', 'lc_last_date', 'lc_last_at', 'lc_last_by'] then return; end if; -- only the ERP's own fields moved
  if coalesce(o ->> 'on_hold', 'false') is distinct from coalesce(n ->> 'on_hold', 'false') then
    if n ->> 'on_hold' = 'true' then return query select 'hold'::text, 'Put on hold'::text, null::text, nullif(n ->> 'hold_reason', '');
    else return query select 'hold'::text, 'Taken off hold'::text, nullif(o ->> 'hold_reason', ''), null::text; end if;
  elsif n ->> 'on_hold' = 'true' and o ->> 'hold_reason' is distinct from n ->> 'hold_reason' then
    return query select 'hold'::text, 'Reason for the hold'::text, nullif(o ->> 'hold_reason', ''), nullif(n ->> 'hold_reason', '');
  end if;
  if coalesce(o ->> 'is_test', 'false') is distinct from coalesce(n ->> 'is_test', 'false') then return query select 'test'::text, case when n ->> 'is_test' = 'true' then 'Marked as a test booking' else 'Test mark taken off' end, null::text, null::text; end if;
  if o ->> 'workflow_status' is distinct from n ->> 'workflow_status' and 'Cancelled' in (coalesce(o ->> 'workflow_status', ''), coalesce(n ->> 'workflow_status', '')) then
    return query select 'cancelled'::text, case when n ->> 'workflow_status' = 'Cancelled' then 'Cancelled the booking' else 'Cancellation taken back' end, null::text, nullif(n ->> 'cancelled_reason', ''); end if;
  if o ->> 'deleted_at' is null and n ->> 'deleted_at' is not null then return query select 'removed'::text, 'Moved the booking to the bin'::text, null::text, nullif(n ->> 'deleted_reason', ''); end if;
  for k, l in select x.key, x.value from jsonb_each_text(public._ff_field_labels()) x where (o -> x.key) is distinct from (n -> x.key) loop
    b := nullif(btrim(coalesce(o ->> k, '')), ''); a := nullif(btrim(coalesce(n ->> k, '')), '');
    if k = any (days) then b := public.rks_ist_date(b::timestamptz)::text; a := public.rks_ist_date(a::timestamptz)::text; end if;
    if b is distinct from a then return query select k, l, b, a; end if;
  end loop;
end $$;
create or replace function public._ff_container_changes(o jsonb, n jsonb) returns table (key text, what text, before text, after text) language plpgsql stable set search_path to 'public' as $$
declare k text; l text; b text; a text;
begin
  if o is null then return query select 'new'::text, 'added'::text, null::text, coalesce(nullif(n ->> 'size_type', ''), 'type not set'); return; end if;
  if n is null then return query select 'removed'::text, 'removed'::text, coalesce(nullif(o ->> 'size_type', ''), 'type not set'), null::text; return; end if;
  for k, l in select x.key, x.value from jsonb_each_text(public._ff_container_labels()) x where (o -> x.key) is distinct from (n -> x.key) loop
    b := nullif(btrim(coalesce(o ->> k, '')), ''); a := nullif(btrim(coalesce(n ->> k, '')), '');
    if b is distinct from a then return query select k, l, b, a; end if;
  end loop;
end $$;

-- the booking and container lines of one booking's History
create or replace function public._ff_history_lines(p_ff uuid, p_t uuid) returns table (at timestamptz, actor uuid, kind text, what text, before text, after text) language sql stable security definer set search_path to 'public' as $$
  with b as (
    select a.changed_at, a.actor_id, c.key, c.what, c.before, c.after, coalesce((a.new_data ->> 'version')::bigint, 0) v
      from public.audit_log a cross join lateral public._ff_booking_changes(a.action, a.old_data, a.new_data) c
     where a.table_name = 'ff_shipments' and a.record_id = p_ff and a.tenant_id = p_t),
  -- several rewrites inside one save are one change: from the first value to the last
  b1 as (select changed_at, actor_id, key, min(what) what, (array_agg(before order by v))[1] bf, (array_agg(after order by v desc))[1] af from b group by 1, 2, 3),
  c as (
    select a.changed_at, a.actor_id, c.what, c.before, c.after, coalesce(nullif(coalesce(a.new_data, a.old_data) ->> 'container_no', ''), 'No number') no
      from public.audit_log a cross join lateral public._ff_container_changes(a.old_data, a.new_data) c
     where a.table_name = 'ff_containers' and coalesce(a.new_data, a.old_data) ->> 'ff_shipment_id' = p_ff::text and a.tenant_id = p_t and a.action in ('INSERT', 'UPDATE', 'DELETE')),
  -- the same change on many containers in one save is one line
  c1 as (select changed_at, actor_id, c.what, c.before bf, c.after af, count(*) n, min(no) no from c group by 1, 2, 3, 4, 5)
  select changed_at, actor_id, 'Booking', what, bf, af from b1
   where not (actor_id is null and key in ('packages', 'gross_weight_kg', 'net_weight_kg', 'number_of_containers') and bf is not null)
     and (bf is distinct from af or key in ('new', 'closed', 'reopened', 'hold', 'test', 'cancelled', 'removed'))
  union all
  select changed_at, actor_id, 'Containers', case when n = 1 then case when no = 'No number' then 'Container' else 'Container ' || no end else n || ' containers' end || ': ' || c1.what, bf, af from c1
$$;

create or replace function public.people_names(p_ids uuid[]) returns table (id uuid, name text) language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.is_admin() then raise exception 'Only an Admin can see this.' using errcode = 'insufficient_privilege'; end if;
  return query select p.id, coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p
    where p.id = any (p_ids[1:500]) and (exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = v_t) or p.tenant_id = v_t);
end $$;

-- F66: who changed what. Newest first, for the open company's admins only. p_find is a booking or invoice number. Without p_auto only changes made by a person are listed.
create or replace function public.rks_activity(p_from date default null, p_to date default null, p_who uuid default null, p_kind text default null, p_find text default null, p_auto boolean default false,
  p_before timestamptz default null, p_limit integer default 100)
returns table (id uuid, at timestamptz, who_id uuid, who text, kind text, ref text, link text, what text, before text, after text) language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_t uuid := public.auth_tenant_id(); a public.audit_log%rowtype; c record; d jsonb; o jsonb; n jsonb; v_n int := 0; v_seen int := 0; v_ids uuid[]; v_ff uuid; v_ref text; v_link text; v_kind text; v_who text; v_stop boolean := false; v_name text;
  v_find text := nullif(btrim(coalesce(p_find, '')), ''); v_like text; v_lim int := least(greatest(coalesce(p_limit, 100), 1), 300); v_last timestamptz; v_from timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := least(coalesce(p_before, 'infinity'), coalesce((p_to + 1)::timestamp at time zone 'Asia/Kolkata', 'infinity'));
  -- tables with nothing a person needs to read here: the lines of an invoice follow its total, step dates follow the tick
  skip constant text[] := array['invoice_lines', 'approvals', 'ff_step_dates', 'costing_reviews', 'access_log', 'container_activity_marks', 'ff_container_activity_marks', 'party_zoho_links'];
  inv constant jsonb := '{"status":"Status","party_name":"Customer","invoice_no":"Invoice no.","proforma_no":"Proforma no.","invoice_date":"Invoice date","due_date":"Due date","currency":"Currency","fx_rate":"Exchange rate","grand_total":"Total","subtotal":"Taxable amount",
    "place_of_supply":"Place of supply","tax_treatment":"Tax","paid_at":"Paid on","paid_amount":"Paid amount","paid_reference":"Payment reference","remarks":"Remarks","cancel_reason":"Cancel reason","delete_reason":"Delete reason","zoho_invoice_number":"Number in Zoho","customer_po_number":"Customer PO no.","doc_kind":"Document"}';
  noise constant text := '(^|_)(id|ids|path|by|token|hash|search|version|key)$|^(created|updated|saved|editing|zoho_last|zoho_push|locked)|_at$|^tenant|^is_self$|^aliases|^extras$|^source|_norm$|^sort|^seq$';
begin
  if v_t is null or not public.is_admin() then raise exception 'Only an Admin can see this.' using errcode = 'insufficient_privilege'; end if;
  if v_find is not null then
    v_like := '%' || replace(replace(replace(v_find, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_ids := array(select s.id from public.ff_shipments s where s.tenant_id = v_t and s.ref ilike v_like limit 50);
    v_ids := v_ids || array(select x.id from public.ff_containers x where x.ff_shipment_id = any (v_ids)) || array(select x.id from public.ff_lifecycle_ticks x where x.ff_shipment_id = any (v_ids))
      || array(select x.id from public.ff_doc_files x where x.ff_shipment_id = any (v_ids))
      || array(select i.id from public.invoices i where i.tenant_id = v_t and (i.ff_shipment_id = any (v_ids) or coalesce(i.invoice_no, '') ilike v_like or coalesce(i.proforma_no, '') ilike v_like or coalesce(i.erp_ref, '') ilike v_like));
    v_ids := v_ids || array(select x.id from public.invoice_receipts x where x.invoice_id = any (v_ids));
    if cardinality(v_ids) = 0 then return; end if;
  end if;
  for a in
    select l.* from public.audit_log l
     where l.tenant_id = v_t and l.changed_at < v_to and (v_from is null or l.changed_at >= v_from)
       and (p_who is null or l.actor_id = p_who) and (p_auto or p_who is not null or l.actor_id is not null) and not (l.table_name = any (skip)) and (v_ids is null or l.record_id = any (v_ids))
       and case coalesce(p_kind, '') when '' then true
         when 'booking' then l.table_name in ('ff_shipments', 'ff_lifecycle_ticks', 'ff_rollovers', 'ff_tranship_vessels', 'vessel_voyages', 'ff_legs') when 'containers' then l.table_name in ('ff_containers', 'ff_container_repairs')
         when 'documents' then l.table_name in ('ff_doc_files', 'ff_doc_drafts', 'ff_documents', 'party_documents', 'agent_documents') when 'invoices' then l.table_name in ('invoices', 'invoice_receipts')
         when 'customers' then l.table_name like 'part%' or l.table_name in ('customer_accounts', 'portal_accounts') when 'rights' then l.table_name in ('access_grants', 'memberships', 'employee_kyc')
         else not (l.table_name in ('ff_shipments', 'ff_lifecycle_ticks', 'ff_rollovers', 'ff_tranship_vessels', 'vessel_voyages', 'ff_legs', 'ff_containers', 'ff_container_repairs', 'ff_doc_files', 'ff_doc_drafts', 'ff_documents', 'party_documents', 'agent_documents',
           'invoices', 'invoice_receipts', 'customer_accounts', 'portal_accounts', 'access_grants', 'memberships', 'employee_kyc') or l.table_name like 'part%') end
     order by l.changed_at desc
  loop
    -- a page ends after enough lines, or after reading 2,000 records with little to show; never in the middle of one save
    if (v_n >= v_lim or v_seen >= 2000) and a.changed_at is distinct from v_last then v_stop := true; exit; end if;
    v_seen := v_seen + 1; v_last := a.changed_at; o := a.old_data; n := a.new_data; d := coalesce(n, o); v_ref := null; v_link := null;
    v_ff := case when a.table_name = 'ff_shipments' then a.record_id else public.try_uuid(d ->> 'ff_shipment_id') end;
    if v_ff is not null then select s.ref into v_ref from public.ff_shipments s where s.id = v_ff and s.tenant_id = v_t; if v_ref is not null then v_link := '/freight/' || v_ff; end if; end if;
    v_who := null;
    if a.actor_id is not null then select coalesce(nullif(btrim(p.name), ''), p.email) into v_who from public.profiles p where p.id = a.actor_id; end if;
    v_who := coalesce(v_who, case when a.actor_id is null then 'The ERP itself' else 'A person no longer here' end);
    v_kind := case when a.table_name = 'ff_shipments' then 'Booking' when a.table_name = 'ff_lifecycle_ticks' then 'Lifecycle' when a.table_name = 'ff_containers' then 'Container' when a.table_name = 'ff_doc_files' then 'Document' when a.table_name = 'invoices' then 'Invoice'
      when a.table_name = 'invoice_receipts' then 'Payment' when a.table_name = 'parties' then 'Customer' when a.table_name = 'access_grants' then 'Right' when a.table_name = 'vessel_voyages' then 'Sailing' when a.table_name = 'record_comments' then 'Comment'
      when a.table_name = 'memberships' then 'Login' when a.table_name = 'lifecycle_steps' then 'Lifecycle list' when a.table_name = 'hs_codes' then 'HS code' when a.table_name = 'soa_months' then 'Agent SOA'
      else initcap(left(replace(regexp_replace(a.table_name, '^(ff|kl|rks|mnr)_', ''), '_', ' '), 1)) || substr(replace(regexp_replace(a.table_name, '^(ff|kl|rks|mnr)_', ''), '_', ' '), 2) end;

    if a.table_name = 'invoices' then
      v_ref := coalesce(nullif(d ->> 'invoice_no', ''), nullif(d ->> 'proforma_no', ''), nullif(d ->> 'erp_ref', ''), 'Draft invoice') || coalesce(' · ' || v_ref, '');
      v_link := case when v_ff is not null then '/freight/' || v_ff || '?tab=invoicing&invoice=' || a.record_id else '/accounts?invoice=' || a.record_id end;
    elsif a.table_name = 'invoice_receipts' then
      select coalesce(i.invoice_no, i.proforma_no, i.erp_ref), '/accounts?invoice=' || i.id into v_ref, v_link from public.invoices i where i.id = public.try_uuid(d ->> 'invoice_id') and i.tenant_id = v_t;
    elsif a.table_name = 'vessel_voyages' then
      select ve.name into v_name from public.vessels ve where ve.id = public.try_uuid(d ->> 'vessel_id'); v_ref := concat_ws(' ', v_name, d ->> 'voyage');
    elsif a.table_name in ('access_grants', 'memberships', 'employee_kyc') then select coalesce(nullif(btrim(p.name), ''), p.email) into v_ref from public.profiles p where p.id = public.try_uuid(d ->> 'user_id');
    elsif v_ref is null then v_ref := left(coalesce(nullif(d ->> 'ref', ''), nullif(d ->> 'display_name', ''), nullif(d ->> 'legal_name', ''), nullif(d ->> 'name', ''), nullif(d ->> 'party_name', ''), nullif(d ->> 'agent_name', ''), nullif(d ->> 'code', ''), nullif(d ->> 'label', '')), 80);
    end if;

    for c in
      select x.what, x.before, x.after from public._ff_booking_changes(a.action, o, n) x where a.table_name = 'ff_shipments'
      union all select coalesce(nullif(d ->> 'container_no', '') || ': ', '') || x.what, x.before, x.after from public._ff_container_changes(o, n) x where a.table_name = 'ff_containers'
      union all select coalesce(d ->> 'step_name', 'Step'), case when a.action = 'UPDATE' then 'Done' end,
          case when a.action = 'INSERT' then case when d ->> 'skipped' = 'true' then 'Not applicable' else 'Done on ' || coalesce(to_char((d ->> 'done_on')::date, 'DD/MM/YYYY'), '-') end when n ->> 'unticked_at' is not null then 'Unticked' || coalesce(': ' || nullif(btrim(n ->> 'untick_reason'), ''), '') else 'Done on ' || coalesce(to_char((n ->> 'done_on')::date, 'DD/MM/YYYY'), '-') end
          where a.table_name = 'ff_lifecycle_ticks' and (a.action = 'INSERT' or a.action = 'UPDATE' and (o ->> 'unticked_at' is distinct from n ->> 'unticked_at' or o ->> 'done_on' is distinct from n ->> 'done_on'))
      union all select replace(coalesce(d ->> 'slot', 'File'), '_', ' ') || coalesce(' version ' || (d ->> 'version'), ''), case when n ->> 'deleted_at' is not null then d ->> 'file_name' end, case when n ->> 'deleted_at' is not null then 'Removed' else d ->> 'file_name' end
          where a.table_name = 'ff_doc_files' and (a.action = 'INSERT' or a.action = 'UPDATE' and o ->> 'deleted_at' is distinct from n ->> 'deleted_at')
      union all select case when a.action = 'INSERT' then 'Made' else 'Deleted' end, null, coalesce(d ->> 'doc_kind', d ->> 'kind') || coalesce(' · ' || (d ->> 'currency') || ' ' || (d ->> 'grand_total'), '') where a.table_name = 'invoices' and a.action in ('INSERT', 'DELETE')
      union all select f.value, nullif(o ->> f.key, ''), nullif(n ->> f.key, '') from jsonb_each_text(inv) f where a.table_name = 'invoices' and a.action = 'UPDATE' and nullif(o ->> f.key, '') is distinct from nullif(n ->> f.key, '')
      union all select case when a.action = 'INSERT' then 'Right given' else 'Right taken away' end, null, d ->> 'key' where a.table_name = 'access_grants' and a.action in ('INSERT', 'DELETE')
      union all select case when a.action = 'INSERT' then 'Comment' else 'Comment changed' end, null, left(d ->> 'body', 200) where a.table_name = 'record_comments' and a.action in ('INSERT', 'UPDATE')
      union all select case a.action when 'INSERT' then 'Added' when 'DELETE' then 'Deleted' else initcap(replace(a.action, '_', ' ')) end, null, null
          where a.table_name not in ('ff_shipments', 'ff_containers', 'ff_lifecycle_ticks', 'ff_doc_files', 'invoices', 'access_grants', 'record_comments') and a.action <> 'UPDATE'
      union all select upper(left(replace(f.key, '_', ' '), 1)) || substr(replace(f.key, '_', ' '), 2), left(nullif(o ->> f.key, ''), 200), left(nullif(n ->> f.key, ''), 200) from jsonb_object_keys(coalesce(n, '{}')) f(key)
          where a.action = 'UPDATE' and a.table_name not in ('ff_shipments', 'ff_containers', 'ff_lifecycle_ticks', 'ff_doc_files', 'invoices', 'access_grants', 'record_comments') and f.key !~ noise
            and nullif(o ->> f.key, '') is distinct from nullif(n ->> f.key, '') and coalesce(n ->> f.key, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-' and coalesce(o ->> f.key, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-'
    loop
      id := a.id; at := a.changed_at; who_id := a.actor_id; who := v_who; kind := v_kind; ref := v_ref; link := v_link; what := c.what; before := c.before; after := c.after; v_n := v_n + 1;
      return next;
    end loop;
  end loop;
  -- the rates of a booking keep their own history (admins only, as here)
  if coalesce(p_kind, '') in ('', 'booking') then
    return query select md5('rate' || r.ff_shipment_id::text || r.changed_at::text || coalesce(r.container_type, ''))::uuid, r.changed_at, r.changed_by, coalesce((select p.name from public.profiles p where p.id = r.changed_by), 'The ERP itself'), 'Rates'::text, s.ref, '/freight/' || s.id,
        'Rates ' || coalesce(r.container_type || ' ', '') || replace(r.field, '_', ' '), r.old_value, r.new_value
      from public.ff_agent_rates_audit r join public.ff_shipments s on s.id = r.ff_shipment_id
     where r.tenant_id = v_t and r.changed_at < v_to and r.changed_at >= greatest(coalesce(v_from, '-infinity'), case when v_stop then v_last else '-infinity' end)
       and (p_who is null or r.changed_by = p_who) and (p_auto or p_who is not null or r.changed_by is not null) and (v_ids is null or s.id = any (v_ids)) order by r.changed_at desc limit 300;
  end if;
  -- there are older changes: the next page starts before this moment
  if v_stop then return query select null::uuid, v_last, null::uuid, null::text, 'more'::text, null::text, null::text, null::text, null::text, null::text; end if;
end $$;

-- the two booking functions, from their present text
do $x$
declare d text; i int; j int; a text; b text;
begin
  d := pg_get_functiondef('public.rks_booking_history_detail(uuid)'::regprocedure);
  a := E'  labels constant jsonb := '; i := position(a in d); b := E'"customer_reference":"Customer reference"}''::jsonb;\n'; j := position(b in d);
  if i = 0 or j < i then raise exception '3391: the label list of rks_booking_history_detail is not as expected'; end if;
  d := left(d, i - 1) || substr(d, j + length(b));
  a := E'    select a.changed_at, coalesce((select p.name from public.profiles p where p.id = a.actor_id), ''System''), ''Booking''::text,'; i := position(a in d);
  b := E'       and (a.action = ''INSERT'' or l.key is not null)\n'; j := position(b in d);
  if i = 0 or j < i then raise exception '3391: the booking lines of rks_booking_history_detail are not as expected'; end if;
  d := left(d, i - 1) || E'    select h.at, coalesce((select p.name from public.profiles p where p.id = h.actor), ''System''), h.kind, h.what, h.before, h.after from public._ff_history_lines(p_ff, v_t) h -- 3391\n' || substr(d, j + length(b));
  execute d;
  d := pg_get_functiondef('public.rks_booking_people(uuid)'::regprocedure);
  a := E'     where a.tenant_id = v_t and a.table_name = ''ff_shipments'' and a.record_id::text = p_ff::text and a.action <> ''INSERT''\n';
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3391: rks_booking_people is not as expected'; end if;
  d := replace(d, a, E'     where a.tenant_id = v_t and a.table_name = ''ff_shipments'' and a.record_id = p_ff and a.action <> ''INSERT''\n       -- 3391: only a change of the booking itself, not the weights, packages and stage the ERP carries over from other work\n       and exists (select 1 from public._ff_booking_changes(a.action, a.old_data, a.new_data) c where c.key not in (''packages'', ''gross_weight_kg'', ''net_weight_kg'', ''number_of_containers'', ''dsr_on_board'', ''dsr_actual_arrival'', ''dsr_port_out''))\n');
  execute d;
end $x$;

revoke all on function public._ff_field_labels(), public._ff_container_labels(), public._ff_booking_changes(text, jsonb, jsonb), public._ff_container_changes(jsonb, jsonb), public._ff_history_lines(uuid, uuid) from public, anon, authenticated;
revoke all on function public.people_names(uuid[]), public.rks_activity(date, date, uuid, text, text, boolean, timestamptz, integer) from public, anon;
grant execute on function public.people_names(uuid[]), public.rks_activity(date, date, uuid, text, text, boolean, timestamptz, integer) to authenticated;
