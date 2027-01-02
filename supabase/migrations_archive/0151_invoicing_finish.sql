-- Round 4: invoicing finished except the Zoho key. Items 1, 3, 7 to 11 of docs/briefs/ROUND4_INVOICING_FINISH.md.
-- Note on file/applied pairing: the 0146 file holds two applied migrations, "round3_credit_hold_trigger_fix" and
-- "round3_credit_hold_party_cast" (try_uuid and the party cast); the 0145 file was applied as one migration.

------------------------------------------------------------ 1. Roles: Finance does invoices; Ops and Documentation do not see them
-- Readers are whoever can read Accounts (Admin, Finance, Management). Preparing is Admin and Finance only.
create or replace function public.can_read_invoices() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.can_read_accounts()
$$;

do $rw$
declare f text;
begin
  for f in select unnest(array['public.save_invoice(jsonb)', 'public.request_invoice_discount(uuid,text)']) loop
    execute replace(pg_get_functiondef(f::regprocedure), '(''admin'', ''finance'', ''ops'', ''documentation'')', '(''admin'', ''finance'')');
  end loop;
end $rw$;

------------------------------------------------------------ 3. Item Zoho IDs: the 459 workbook ids are RKS's
update public.invoice_items set zoho_item_id_rks = zoho_item_id_source where zoho_item_id_rks is null and zoho_item_id_source is not null;

------------------------------------------------------------ 7/8. Zoho connection status and the id mapping (no secrets here)
-- The secrets live only in Supabase secrets. This table records what is safe to show: connected or not, the data centre,
-- and when the connection was last checked. Only the edge function (service role) writes it.
create table if not exists public.zoho_connections (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  connected boolean not null default false,
  data_centre text,
  org_name text,
  last_check_at timestamptz,
  last_error text,
  last_status_read_at timestamptz,
  items_matched integer,
  items_unmatched integer
);
alter table public.zoho_connections enable row level security;
drop policy if exists "read zoho_connections" on public.zoho_connections;
create policy "read zoho_connections" on public.zoho_connections for select using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin', 'finance'));
insert into public.zoho_connections (tenant_id) select id from public.tenants on conflict do nothing;

-- Zoho ids the push needs, filled from Zoho by the connector: taxes (5% and 18%, intra and inter state) and currencies.
create table if not exists public.zoho_mappings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null check (kind in ('tax', 'currency')),
  key text not null,           -- IGST5, IGST18, GST5 (CGST+SGST), GST18, INR, USD
  zoho_id text not null,
  zoho_name text,
  updated_at timestamptz not null default now(),
  unique (tenant_id, kind, key)
);
alter table public.zoho_mappings enable row level security;
drop policy if exists "read zoho_mappings" on public.zoho_mappings;
create policy "read zoho_mappings" on public.zoho_mappings for select using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin', 'finance'));

-- The connector reports its result with the service role (never from the browser).
create or replace function public.record_zoho_connection(p_tenant uuid, p_connected boolean, p_dc text, p_org text, p_error text, p_matched integer default null, p_unmatched integer default null)
returns void language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can record this.' using errcode = 'insufficient_privilege'; end if;
  insert into public.zoho_connections (tenant_id, connected, data_centre, org_name, last_check_at, last_error, items_matched, items_unmatched)
  values (p_tenant, p_connected, p_dc, p_org, now(), p_error, p_matched, p_unmatched)
  on conflict (tenant_id) do update set connected = excluded.connected, data_centre = excluded.data_centre, org_name = excluded.org_name,
    last_check_at = now(), last_error = excluded.last_error, items_matched = coalesce(excluded.items_matched, public.zoho_connections.items_matched),
    items_unmatched = coalesce(excluded.items_unmatched, public.zoho_connections.items_unmatched);
end $fn$;
revoke all on function public.record_zoho_connection(uuid, boolean, text, text, text, integer, integer) from public, anon, authenticated;

create or replace function public.record_zoho_mapping(p_tenant uuid, p_kind text, p_key text, p_zoho_id text, p_name text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can record this.' using errcode = 'insufficient_privilege'; end if;
  insert into public.zoho_mappings (tenant_id, kind, key, zoho_id, zoho_name) values (p_tenant, p_kind, p_key, p_zoho_id, p_name)
  on conflict (tenant_id, kind, key) do update set zoho_id = excluded.zoho_id, zoho_name = excluded.zoho_name, updated_at = now();
end $fn$;
revoke all on function public.record_zoho_mapping(uuid, text, text, text, text) from public, anon, authenticated;

-- Kinetic's item ids come from Kinetic's Zoho by exact item name (on first connect); the connector reports each match here.
create or replace function public.record_zoho_item(p_item uuid, p_company text, p_zoho_id text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can record this.' using errcode = 'insufficient_privilege'; end if;
  if p_company = 'kinetic' then update public.invoice_items set zoho_item_id_kinetic = p_zoho_id where id = p_item;
  elsif p_company = 'rks' then update public.invoice_items set zoho_item_id_rks = p_zoho_id where id = p_item;
  else raise exception 'Unknown company.' using errcode = 'restrict_violation'; end if;
end $fn$;
revoke all on function public.record_zoho_item(uuid, text, text) from public, anon, authenticated;

-- A party's Zoho contact, set by staff (by hand before the connection, picked from Zoho after it).
create or replace function public.link_party_zoho(p_party uuid, p_contact text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text;
begin
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can link a Zoho contact.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if coalesce(trim(p_contact), '') = '' then
    delete from public.party_zoho_links where tenant_id = public.auth_tenant_id() and party_id = p_party;
  else
    insert into public.party_zoho_links (tenant_id, party_id, zoho_contact_id, linked_by) values (public.auth_tenant_id(), p_party, trim(p_contact), v_me)
    on conflict (tenant_id, party_id) do update set zoho_contact_id = trim(p_contact), linked_by = v_me, linked_at = now();
  end if;
end $fn$;
revoke all on function public.link_party_zoho(uuid, text) from public, anon;
grant execute on function public.link_party_zoho(uuid, text) to authenticated;

------------------------------------------------------------ 9. Hourly status read: does nothing while no company is connected
-- The status read itself runs in the Zoho edge function. This job only asks it to run, and only when a company is connected
-- and pg_net is available to make the call (the call is switched on at connect day; see docs/ZOHO_CONNECT.md).
create or replace function public.zoho_hourly_status() returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare n integer := 0; r record; v_key text; v_url text;
begin
  for r in select c.tenant_id from public.zoho_connections c where c.connected loop
    if exists (select 1 from public.invoices i where i.tenant_id = r.tenant_id and i.made_in_erp and i.zoho_invoice_id is not null
                and coalesce(i.zoho_status, 'Draft') not in ('Paid', 'Void')) then
      n := n + 1;
    end if;
  end loop;
  if n = 0 or to_regnamespace('net') is null then return n; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'zoho_cron_key' limit 1;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'zoho_function_url' limit 1;
  if v_key is null or v_url is null then return n; end if;
  perform net.http_post(url := v_url, headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'), body := jsonb_build_object('action', 'status_sweep'));
  return n;
end $fn$;
revoke all on function public.zoho_hourly_status() from public, anon, authenticated;
select cron.unschedule('zoho-status') where exists (select 1 from cron.job where jobname = 'zoho-status');
select cron.schedule('zoho-status', '10 * * * *', 'select public.zoho_hourly_status()');

------------------------------------------------------------ 10. Portal document-fee invoices go through the same flow
-- A fee invoice is now a Proforma made by save_invoice (so it has tax, the ERP reference and the lock), linked to the
-- request. Finance creates the Tax Invoice, then Zoho; the release waits for Paid (document_release_blocked_reason).
create or replace function public.raise_document_invoice(p_request uuid) returns text
language plpgsql security definer set search_path to 'public' as $fn$
declare v_req public.document_requests%rowtype; v_b public.bookings%rowtype; v_fee numeric; v_id uuid; v_ref text; v_party uuid;
begin
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can raise an invoice.' using errcode = 'insufficient_privilege'; end if;
  select * into v_req from public.document_requests where id = p_request and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That document request does not exist.' using errcode = 'no_data_found'; end if;
  if v_req.status <> 'Approved' then raise exception 'The request is %; an invoice is raised only once it is Approved.', v_req.status using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.invoices where document_request_id = p_request) then raise exception 'An invoice has already been raised for this request.' using errcode = 'restrict_violation'; end if;
  v_fee := public.document_fee_for(v_req.doc_type);   -- refuses, with its reason, a fee nobody has priced
  select * into v_b from public.bookings where id = v_req.booking_id;
  v_party := public.try_uuid(v_b.booking_party_id);
  v_id := public.save_invoice(jsonb_build_object('doc_type', 'sales', 'party_id', v_party, 'booking_id', v_req.booking_id, 'currency', 'INR',
            'notes', 'Document fee: ' || v_req.doc_type,
            'lines', jsonb_build_array(jsonb_build_object('particulars', 'Document fee: ' || v_req.doc_type, 'qty', 1, 'rate', v_fee, 'currency', 'INR', 'gst_rate', 18, 'rate_source', 'typed'))));
  update public.invoices set document_request_id = p_request, kind = 'document' where id = v_id returning erp_ref into v_ref;
  return v_ref;
end $fn$;
revoke all on function public.raise_document_invoice(uuid) from public, anon;
grant execute on function public.raise_document_invoice(uuid) to authenticated;

------------------------------------------------------------ 11. Round 3 leftovers
-- (a) Discount check against the rate-card price when the shipment was not made from a quote.
create or replace function public.ff_rate_card_reference(p_ff uuid) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select sum(rc.rate) from public.rate_cards rc join public.ff_shipments s on s.id = p_ff and s.tenant_id = rc.tenant_id
   where rc.tenant_id = public.auth_tenant_id() and rc.active and rc.side = 'sell' and rc.currency = 'USD' and rc.mode = s.mode
     and (rc.origin is null or lower(rc.origin) = lower(s.origin)) and (rc.destination is null or lower(rc.destination) = lower(s.destination))
     and rc.valid_from <= current_date and (rc.valid_to is null or rc.valid_to >= current_date)
$$;
revoke all on function public.ff_rate_card_reference(uuid) from public, anon;
grant execute on function public.ff_rate_card_reference(uuid) to authenticated;

-- The price a cut is measured against: the quoted price if there is one, else the matching rate cards.
create or replace function public.ff_discount_reference(p_ff uuid) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select quoted_sell from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id()), public.ff_rate_card_reference(p_ff))
$$;
revoke all on function public.ff_discount_reference(uuid) from public, anon;
grant execute on function public.ff_discount_reference(uuid) to authenticated;

create or replace function public.guard_discount() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare pct numeric; v_ref numeric;
begin
  if new.sell_amount is not distinct from old.sell_amount then return new; end if;
  if coalesce(current_setting('app.discount_apply', true), '') = '1' then return new; end if;
  if new.sell_amount >= old.sell_amount then return new; end if;
  v_ref := coalesce(new.quoted_sell, (select sum(rc.rate) from public.rate_cards rc where rc.tenant_id = new.tenant_id and rc.active and rc.side = 'sell' and rc.currency = 'USD'
             and rc.mode = new.mode and (rc.origin is null or lower(rc.origin) = lower(new.origin)) and (rc.destination is null or lower(rc.destination) = lower(new.destination))
             and rc.valid_from <= current_date and (rc.valid_to is null or rc.valid_to >= current_date)));
  if v_ref is null or new.sell_amount >= v_ref then return new; end if;
  select coalesce(max(discount_approval_pct), 5) into pct from public.company_settings where tenant_id = new.tenant_id;
  if new.sell_amount < v_ref * (1 - pct / 100) then
    raise exception 'A sell price more than % percent below the quoted or rate-card price needs approval. Use "Request a discount".', pct using errcode = 'restrict_violation';
  end if;
  return new;
end $fn$;

create or replace function public.request_discount(p_ff uuid, p_new numeric, p_reason text) returns text
language plpgsql security definer set search_path to 'public' as $fn$
declare s public.ff_shipments%rowtype; pct numeric; v_me text; v_ref numeric;
begin
  if not public.can_write_ff() then raise exception 'You cannot change a shipment price.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That shipment does not exist.' using errcode = 'no_data_found'; end if;
  if p_new is null or p_new < 0 then raise exception 'Enter the new sell price.' using errcode = 'restrict_violation'; end if;
  v_ref := public.ff_discount_reference(p_ff);
  if v_ref is null then raise exception 'This shipment has no quoted or rate-card price to compare with.' using errcode = 'restrict_violation'; end if;
  select coalesce(max(discount_approval_pct), 5) into pct from public.company_settings where tenant_id = s.tenant_id;
  select name into v_me from public.profiles where id = auth.uid();
  if p_new >= v_ref * (1 - pct / 100) then
    perform set_config('app.discount_apply', '1', true);
    update public.ff_shipments set sell_amount = p_new where id = s.id;
    perform set_config('app.discount_apply', '', true);
    return 'applied';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required for a discount of more than % percent.', pct using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals where entity_type = 'discount' and entity_id = s.id::text and status = 'Pending') then
    raise exception 'A discount for this shipment is already waiting for approval.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'discount', s.id::text, s.ref,
          'Discount on ' || s.ref || ': sell ' || s.sell_amount || ' to ' || p_new || ' against a reference price of ' || v_ref || ' (' || round((1 - p_new / nullif(v_ref, 0)) * 100, 1) || '% below)',
          coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('discountFfId', s.id, 'newSell', p_new, 'oldSell', s.sell_amount, 'quotedSell', v_ref, 'reason', p_reason));
  return 'requested';
end $fn$;

-- (b) The Tracker's credit-hold flag for bookings comes from the real status (shipments already did).
create or replace view public.tracker_view with (security_invoker = true) as
 SELECT b.tenant_id, 'booking'::text AS kind, b.id, b.booking_ref AS ref, b.booking_party_name AS customer, b.direction AS mode_or_direction, b.pol, b.pod,
    NULLIF(concat_ws(' '::text, b.vessel_name, b.voyage_no), ''::text) AS carrier,
    NULLIF(array_to_string(b.container_nos, ', '::text), ''::text) AS cargo_ref, b.etd, b.eta,
    booking_stage(b.id, b.direction, b.cancelled, b.voided) AS stage,
    booking_next_action(b.id, b.direction, b.cancelled, b.voided) AS next_action,
    la.changed_at AS last_update_at, la.actor_name AS last_update_by,
    COALESCE(b.cancelled, false) AS cancelled, COALESCE(b.voided, false) AS voided,
    NOT COALESCE(b.cancelled, false) AND NOT COALESCE(b.voided, false) AND (EXISTS ( SELECT 1
           FROM unnest(ARRAY[b.planned_si_cutoff, b.planned_vgm_cutoff, b.planned_cy_cutoff]) c(c)
          WHERE c.c IS NOT NULL AND c.c >= now() AND c.c <= (now() + '3 days'::interval))) AS flag_cutoff,
    b.direction = 'Import'::text AND NOT COALESCE(b.cancelled, false) AND NOT COALESCE(b.voided, false) AND b.free_days_dest IS NOT NULL AND (COALESCE(b.arrival_date, b.eta::date) + b.free_days_dest) >= CURRENT_DATE AND (COALESCE(b.arrival_date, b.eta::date) + b.free_days_dest) <= (CURRENT_DATE + 3) AS flag_free_days,
    COALESCE(b.workflow_status = 'Hold', false) AS flag_credit_hold,
    lower(concat_ws(' '::text, b.booking_ref, b.booking_party_name, b.pol, b.pod, b.vessel_name, b.voyage_no, b.hbl_no, b.mbl_no, array_to_string(b.container_nos, ' '::text), ( SELECT string_agg((x.bl_number || ' '::text) || COALESCE(x.mbl_number, ''::text), ' '::text) AS string_agg
           FROM bls x
          WHERE x.booking_id = b.id))) AS search_text,
    b.created_at, b.is_test, b.sales_owner_id,
    ( SELECT p.name FROM profiles p WHERE p.id = b.sales_owner_id) AS sales_owner_name,
    false AS flag_vendor_bill
   FROM bookings b
     LEFT JOIN LATERAL last_update_of(b.id) la(changed_at, actor_name) ON true
  WHERE is_staff()
UNION ALL
 SELECT f.tenant_id, 'ff'::text AS kind, f.id, f.ref, f.customer_name AS customer, f.mode AS mode_or_direction, f.origin AS pol, f.destination AS pod,
    NULLIF(COALESCE(f.carrier_name, concat_ws(' '::text, f.airline, f.flight_no)), ''::text) AS carrier,
    NULLIF(COALESCE(f.awb_no, f.lr_number, f.number_of_containers), ''::text) AS cargo_ref, f.etd, f.eta,
        CASE WHEN f.workflow_status = 'Cancelled'::text THEN 'Cancelled'::text ELSE f.stage END AS stage,
        CASE
            WHEN f.workflow_status = 'Cancelled'::text OR f.stage = 'Closed'::text THEN NULL::text
            ELSE ( SELECT s.name
               FROM ( VALUES (1,'Booking'::text), (2,'Carrier & Pickup'::text), (3,'Documentation'::text), (4,'Export & Transit'::text), (5,'Arrival & Delivery'::text), (6,'Financial Close'::text), (7,'Closed'::text)) s(ord, name)
              WHERE s.ord = (( SELECT s2.ord + 1
                       FROM ( VALUES (1,'Booking'::text), (2,'Carrier & Pickup'::text), (3,'Documentation'::text), (4,'Export & Transit'::text), (5,'Arrival & Delivery'::text), (6,'Financial Close'::text), (7,'Closed'::text)) s2(ord, name)
                      WHERE s2.name = f.stage)))
        END AS next_action,
    la.changed_at AS last_update_at, la.actor_name AS last_update_by,
    COALESCE(f.workflow_status = 'Cancelled'::text, false) AS cancelled, false AS voided, false AS flag_cutoff, false AS flag_free_days,
    COALESCE(f.credit_hold, false) AS flag_credit_hold,
    lower(concat_ws(' '::text, f.ref, f.customer_name, f.origin, f.destination, f.carrier_name, f.mbl_no, f.awb_no, f.lr_number, f.vessel_name, f.voyage_no)) AS search_text,
    f.created_at, f.is_test, f.sales_owner_id,
    ( SELECT p.name FROM profiles p WHERE p.id = f.sales_owner_id) AS sales_owner_name,
    (EXISTS ( SELECT 1 FROM vendor_bills vb WHERE vb.ff_shipment_id = f.id AND vb.status = 'Variance'::text)) AS flag_vendor_bill
   FROM ff_shipments f
     LEFT JOIN LATERAL last_update_of(f.id) la(changed_at, actor_name) ON true
  WHERE is_staff();
