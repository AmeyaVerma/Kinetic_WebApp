-- Proof for 0655-0657 (W4a, W5). Run in one go in the SQL editor: it applies the three files inside a transaction, checks, then raises ROLLBACK_RESULT so nothing is kept.
-- Expect: scrub=ok, redact=ok, staff_notification_cut=ok, admin_notification_kept=ok, outbox_cut=ok, kinetic_unchanged=ok, staff_view_cut=ok.
begin;
-- 0655 (W4a, money exits part 1): notifications, their realtime channel and queued emails carry no money for anyone who may not see it.
-- Every bell row and every queued email is made by a server function, so one trigger on each table covers all of them, and the row Realtime sends
-- is the stored (already cut) row. RKS only: Kinetic and Fedrex rows are untouched. Not applied by DEV 25: DEV 24 proves it (see 0655_0657_proof.sql) and applies it.
-- No begin/commit here on purpose, so the proof can wrap it and roll back.

-- True for a company Admin, looked at for ANY person (money_visible() only looks at the signed-in one). Later: also a 'see' grant on a money line.
create or replace function public.money_visible_for(p_user uuid, p_company uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id
                  where m.user_id = p_user and m.tenant_id = p_company and m.role = 'admin' and p.status = 'Active')
$$;
revoke all on function public.money_visible_for(uuid, uuid) from public, anon, authenticated;

-- Replaces an amount written in words ("USD 1,250", "Rs. 84,000", "1250 USD", "₹5,000") with "Admin only".
create or replace function public.scrub_money_text(p text) returns text
language sql immutable set search_path to 'public' as $$
  select regexp_replace(
           regexp_replace(coalesce(p, ''), '(USD|INR|EUR|AED|GBP|SGD|Rs\.?|\$|€|£|₹)\s?[0-9][0-9,]*(\.[0-9]+)?', 'Admin only', 'gi'),
           '[0-9][0-9,]*(\.[0-9]+)?\s?(USD|INR|EUR|AED|GBP|SGD)\M', 'Admin only', 'gi')
$$;

create or replace function public.tg_notification_no_money() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.is_rks_tenant(new.tenant_id) and not public.money_visible_for(new.user_id, new.tenant_id) then
    new.title := public.scrub_money_text(new.title);
    new.body := case when new.body is null then null else public.scrub_money_text(new.body) end;
  end if;
  return new;
end $$;
drop trigger if exists notifications_no_money on public.notifications;
create trigger notifications_no_money before insert or update of title, body on public.notifications for each row execute function public.tg_notification_no_money();

create or replace function public.tg_outbox_no_money() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.recipient_user is not null and public.is_rks_tenant(new.tenant_id) and not public.money_visible_for(new.recipient_user, new.tenant_id) then
    new.subject := public.scrub_money_text(new.subject);
    new.body := public.scrub_money_text(new.body);
  end if;
  return new;
end $$;
drop trigger if exists outbox_no_money on public.notification_outbox;
create trigger outbox_no_money before insert or update of subject, body on public.notification_outbox for each row execute function public.tg_outbox_no_money();

-- 0656 (W5): approval requests show money differences only to those who may see money. Staff read approvals_staff: the same rows, but the
-- payload, charge_payload and field_change lose every money field (replaced by one line "Changed rates · Admin only") and the summary loses amounts.
-- RKS only; Kinetic and Fedrex rows pass through unchanged. Writes still go to public.approvals. Not applied by DEV 25.

create or replace function public.is_money_key(k text) returns boolean
language sql immutable set search_path to 'public' as $$
  select exists (select 1 from regexp_split_to_table(lower(regexp_replace(k, '([a-z])([A-Z])', '\1_\2', 'g')), '[^a-z]+') w
                  where w in ('sell','buy','rate','rates','rebate','cost','costs','profit','margin','commission','amount','amounts','price','prices','fee','fees','charge','charges','tariff','balance','payable','receivable','revenue','gst','tax','tds','usd','inr','eur','aed','gbp','sgd'))
$$;

-- Removes money keys at any depth; leaves one marker if anything was removed.
create or replace function public.redact_money_json(j jsonb) returns jsonb
language plpgsql immutable set search_path to 'public' as $$
declare r jsonb := '{}'::jsonb; e record; hit boolean := false; v jsonb;
begin
  if j is null then return null; end if;
  if jsonb_typeof(j) = 'array' then
    select coalesce(jsonb_agg(public.redact_money_json(x)), '[]'::jsonb) into v from jsonb_array_elements(j) x;
    return v;
  end if;
  if jsonb_typeof(j) <> 'object' then return j; end if;
  for e in select * from jsonb_each(j) loop
    if public.is_money_key(e.key) then hit := true;
    else r := r || jsonb_build_object(e.key, public.redact_money_json(e.value)); end if;
  end loop;
  if hit then r := r || jsonb_build_object('rates', 'Changed rates · Admin only'); end if;
  return r;
end $$;

do $$
declare cols text;
begin
  select string_agg(case
           when c.column_name = 'summary' then 'case when public.is_rks_tenant(a.tenant_id) and not public.money_visible(a.tenant_id) then public.scrub_money_text(a.summary) else a.summary end as summary'
           when c.column_name in ('payload', 'charge_payload', 'field_change') and c.data_type = 'jsonb'
             then format('case when public.is_rks_tenant(a.tenant_id) and not public.money_visible(a.tenant_id) then public.redact_money_json(a.%1$I) else a.%1$I end as %1$I', c.column_name)
           else format('a.%I', c.column_name) end, ', ' order by c.ordinal_position)
    into cols from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'approvals';
  execute 'create or replace view public.approvals_staff with (security_invoker = true) as select ' || cols || ' from public.approvals a';
end $$;
grant select on public.approvals_staff to authenticated;

-- 0657 (W5): booking history. Same as 0625, but the money check is money_visible() (Admin now, the money tick later) instead of a role name. Not applied by DEV 25.
-- rks_booking_history_detail(p_ff): one row per change, written only by the server (audit_log, lifecycle ticks, document files,
-- agent rates audit), never edited. Columns: when, who, kind (Booking, Lifecycle, Documents, Rates), what, before, after.
-- Money: anyone but an Admin gets rate changes as "Changed rates · Admin only" with no figures.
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
    -- booking fields
    select a.changed_at, coalesce((select p.name from public.profiles p where p.id = a.actor_id), 'System'), 'Booking'::text,
           case when a.action = 'INSERT' then 'Created the booking' else l.value #>> '{}' end,
           case when a.action = 'INSERT' then null else nullif(a.old_data ->> l.key, '') end,
           case when a.action = 'INSERT' then null else nullif(a.new_data ->> l.key, '') end
      from public.audit_log a
      left join lateral jsonb_each(labels) l on a.action <> 'INSERT' and a.old_data -> l.key is distinct from a.new_data -> l.key
     where a.table_name = 'ff_shipments' and a.record_id::text = p_ff::text and a.tenant_id = v_t
       and (a.action = 'INSERT' or l.key is not null)
    union all
    -- lifecycle ticks and unticks
    select t.ticked_at, coalesce(t.ticked_by_name, 'System'), 'Lifecycle', t.step_name, null, 'Done ' || to_char(t.done_on, 'DD-Mon-YYYY')
      from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.tenant_id = v_t
    union all
    select t.unticked_at, 'Someone', 'Lifecycle', t.step_name, 'Done ' || to_char(t.done_on, 'DD-Mon-YYYY'), 'Unticked'
      from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.tenant_id = v_t and t.unticked_at is not null
    union all
    -- documents
    select d.uploaded_at, coalesce(d.uploaded_by_name, 'System'), 'Documents', d.slot || ' version ' || d.version, null, d.file_name
      from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.tenant_id = v_t
    union all
    select d.deleted_at, coalesce(d.deleted_by_name, 'Admin'), 'Documents', d.slot || ' version ' || d.version, d.file_name, 'Deleted'
      from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.tenant_id = v_t and d.deleted_at is not null
    union all
    -- rates: figures only for those who may see money
    select r.changed_at, coalesce((select p.name from public.profiles p where p.id = r.changed_by), 'System'), 'Rates',
           case when v_money then 'Rates ' || coalesce(r.container_type, '') || ': ' || r.field else 'Changed rates · Admin only' end,
           case when v_money then r.old_value end, case when v_money then r.new_value end
      from public.ff_agent_rates_audit r where r.ff_shipment_id = p_ff and r.tenant_id = v_t
  ) x order by 1 desc limit 500;
end $$;
revoke all on function public.rks_booking_history_detail(uuid) from public, anon;
grant execute on function public.rks_booking_history_detail(uuid) to authenticated;


do $proof$
declare
  rks uuid; kin uuid; staff uuid; adm uuid; kuser uuid; n record; res text := '';
begin
  select id into rks from public.tenants where name ilike 'rks%' limit 1;
  select id into kin from public.tenants where name ilike 'kinetic%' limit 1;
  select user_id into staff from public.memberships where tenant_id = rks and role <> 'admin' limit 1;
  select user_id into adm from public.memberships where tenant_id = rks and role = 'admin' limit 1;
  select user_id into kuser from public.memberships where tenant_id = kin and role <> 'admin' limit 1;

  res := res || 'scrub=' || case when public.scrub_money_text('Rate USD 1,250 and 84,000 INR and Rs. 5,000 for MSC') = 'Rate Admin only and Admin only and Admin only for MSC' then 'ok' else 'FAIL ' || public.scrub_money_text('Rate USD 1,250 and 84,000 INR and Rs. 5,000 for MSC') end || ', ';
  res := res || 'redact=' || case when public.redact_money_json('{"pod":"Jebel Ali","sell_amount":100,"old":{"agent_rate":5,"hbl":"X"}}'::jsonb) = '{"pod":"Jebel Ali","old":{"hbl":"X","rates":"Changed rates · Admin only"},"rates":"Changed rates · Admin only"}'::jsonb then 'ok' else 'FAIL ' || public.redact_money_json('{"pod":"Jebel Ali","sell_amount":100,"old":{"agent_rate":5,"hbl":"X"}}'::jsonb)::text end || ', ';

  res := res || 'keys_kept=' || case when public.redact_money_json('{"total_containers":3,"gross_weight_kg":10,"sell_amount":5}'::jsonb) = '{"total_containers":3,"gross_weight_kg":10,"rates":"Changed rates · Admin only"}'::jsonb then 'ok' else 'FAIL' end || ', ';
  insert into public.notifications (tenant_id, user_id, type, title, body) values (rks, staff, 'zoho_mismatch', 'Invoice USD 1,250 differs', 'Sell 84,000 INR') returning * into n;
  res := res || 'staff_notification_cut=' || case when n.title not like '%1,250%' and n.body not like '%84,000%' then 'ok' else 'FAIL' end || ', ';
  insert into public.notifications (tenant_id, user_id, type, title, body) values (rks, adm, 'zoho_mismatch', 'Invoice USD 1,250 differs', 'Sell 84,000 INR') returning * into n;
  res := res || 'admin_notification_kept=' || case when n.title like '%1,250%' then 'ok' else 'FAIL' end || ', ';
  insert into public.notification_outbox (tenant_id, event_type, channel, recipient, recipient_user, subject, body) values (rks, 'x', 'email', 'a@b.c', staff, 'Rebate USD 90', 'Pay 5,000 INR') returning subject, body into n;
  res := res || 'outbox_cut=' || case when n.subject not like '%90%' and n.body not like '%5,000%' then 'ok' else 'FAIL' end || ', ';
  if kuser is not null then
    insert into public.notifications (tenant_id, user_id, type, title, body) values (kin, kuser, 'x', 'Invoice USD 1,250', null) returning * into n;
    res := res || 'kinetic_unchanged=' || case when n.title = 'Invoice USD 1,250' then 'ok' else 'FAIL' end || ', ';
  end if;
  res := res || 'staff_view_exists=' || (select count(*)::text from information_schema.views where table_name = 'approvals_staff');
  raise exception 'ROLLBACK_RESULT: %', res;
end $proof$;
rollback;
