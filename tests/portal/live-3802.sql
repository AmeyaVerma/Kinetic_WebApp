-- Live bodies of 26 Dec 2026 that 3802 changes, for rules-db.sql
CREATE OR REPLACE FUNCTION public.rks_portal_hbl_drafts()
 RETURNS TABLE(id uuid, booking_ref text, pol text, pod text, version integer, file_name text, sent_at timestamp with time zone, status text, decided_at timestamp with time zone, decided_by_name text, correction text, can_open boolean, can_answer boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_role text;
begin
  if coalesce(public.portal_kind(), '') <> 'customer' then return; end if;
  select pa.portal_role into v_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id();
  return query
  select r.id, f.ref, f.port_of_loading, f.destination, r.version, d.file_name, r.sent_at, r.status, r.decided_at, r.decided_by_name, r.correction,
         (d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded'),
         (r.status = 'Waiting' and coalesce(v_role, 'Admin') in ('Admin', 'Operations', 'Booker'))
    from public.ff_hbl_draft_reviews r
    join public.ff_shipments f on f.id = r.ff_shipment_id
    join public.ff_doc_files d on d.id = r.doc_file_id
   where r.tenant_id = public.auth_tenant_id() and r.status <> 'Withdrawn' and public.rks_portal_owns_ff(r.ff_shipment_id)
   order by r.sent_at desc;
end $function$;

CREATE OR REPLACE FUNCTION public.rks_portal_shipments()
 RETURNS TABLE(id uuid, ref text, direction text, mode text, customer_reference text, origin text, port_of_loading text, destination text, fpod text, etd date, eta date, workflow_status text, lc_stage text, lc_closed boolean, on_hold boolean, do_issued boolean, hbl_no text, container_type text, number_of_containers text, created_at timestamp with time zone, hbl_draft_waiting boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select f.id, f.ref, f.booking_type, f.mode, f.customer_reference, f.origin, f.port_of_loading, f.destination,
         f.fpod, coalesce(f.pol_etd::date, f.etd), coalesce(f.pod_eta::date, f.eta), f.workflow_status, f.lc_stage,
         f.lc_closed, f.on_hold, f.do_issued, f.hbl_no, f.container_type, f.number_of_containers::text, f.created_at,
         exists (select 1 from public.ff_hbl_draft_reviews r where r.ff_shipment_id = f.id and r.status = 'Waiting')
    from public.ff_shipments f
   where public.rks_portal_party() is not null
     and f.tenant_id = public.auth_tenant_id()
     and f.deleted_at is null
     and not f.is_consol_parent
     and (not f.is_test or public.rks_portal_is_test_login())
     and public.rks_portal_party() in (public.try_uuid(f.booking_party_id::text), public.try_uuid(f.customer_id::text))
   order by f.created_at desc
$function$;

CREATE OR REPLACE FUNCTION public.rks_portal_shipment(p_ref text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f public.ff_shipments%rowtype;
begin
  if public.rks_portal_party() is null then return null; end if;
  select * into f from public.ff_shipments s
   where s.ref = p_ref and s.tenant_id = public.auth_tenant_id() and s.deleted_at is null and not s.is_consol_parent
     and (not s.is_test or public.rks_portal_is_test_login())
     and public.rks_portal_party() in (public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text))
   limit 1;
  if not found then return null; end if;
  return jsonb_build_object(
    'id', f.id, 'ref', f.ref, 'direction', f.booking_type, 'mode', f.mode, 'customer_reference', f.customer_reference,
    'origin', f.origin, 'port_of_loading', f.port_of_loading, 'destination', f.destination, 'fpod', f.fpod,
    'etd', coalesce(f.pol_etd::date, f.etd::date), 'eta', coalesce(f.pod_eta::date, f.eta::date), 'fpod_eta', f.fpod_eta,
    'workflow_status', f.workflow_status, 'lc_stage', f.lc_stage, 'lc_closed', f.lc_closed, 'on_hold', f.on_hold,
    'do_issued', f.do_issued, 'hbl_no', f.hbl_no, 'line_name', f.line_name, 'vessel_name', f.vessel_name, 'voyage_no', f.voyage_no,
    'shipper', f.shipper, 'consignee', f.consignee, 'notify_party', f.notify_party, 'commodity', f.commodity,
    'packages', f.packages::text, 'package_type', f.package_type, 'gross_weight_kg', f.gross_weight_kg::text,
    'free_days', f.free_days,
    'free_until', case when public.is_rks_tenant(f.tenant_id) and exists (select 1 from public._container_days(f.tenant_id, true, f.id) x where x.last_day is not null and x.returned_on is null)
                       then (select min(x.last_day) from public._container_days(f.tenant_id, true, f.id) x where x.returned_on is null)
                       when f.free_days > 0 and coalesce(f.pod_eta::date, f.eta::date) is not null
                       then coalesce(f.pod_eta::date, f.eta::date) + (f.free_days - 1) end,
    'hbl_draft_waiting', exists (select 1 from public.ff_hbl_draft_reviews r where r.ff_shipment_id = f.id and r.status = 'Waiting'),
    'containers', coalesce((select jsonb_agg(jsonb_build_object('container_no', c.container_no, 'size_type', c.size_type,
                                                                'seal_no', coalesce(c.custom_seal_no, c.seal_no)) order by c.container_no)
                              from public.ff_containers c where c.ff_shipment_id = f.id), '[]'::jsonb),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'slot', d.slot, 'version', d.version,
                                                               'file_name', d.file_name, 'published_at', d.uploaded_at) order by d.uploaded_at desc)
                             from public.ff_doc_files d
                            where d.ff_shipment_id = f.id and d.visible_to_portal and d.deleted_at is null
                              and coalesce(d.status, '') <> 'Superseded' and public._rks_portal_slot_mine(d.slot)), '[]'::jsonb)
  );
end $function$;

CREATE OR REPLACE FUNCTION public.rks_portal_document_file(p_file uuid)
 RETURNS TABLE(tenant_id uuid, storage_path text, file_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select d.tenant_id, d.storage_path, d.file_name
    from public.ff_doc_files d
   where d.id = p_file
     and d.id in (select x.id from public.rks_portal_documents() x)
$function$;

CREATE OR REPLACE FUNCTION public.tg_ff_doc_portal_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.visible_to_portal and not public._rks_portal_slot_ok(new.slot) then
    raise exception 'This document is internal and is never shown on the portal. Only the HBL, HBL draft, arrival notice, DO, freight certificate and our own invoices can be.' using errcode = 'restrict_violation';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.tg_portal_ff_events()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_party uuid := coalesce(new.booking_party_id, public.try_uuid(new.customer_id)); v_ref text := coalesce(new.ref, 'your shipment');
begin
  if v_party is null or new.deleted_at is not null or coalesce(new.is_test, false) then return new; end if;
  if coalesce(new.house_doc_version, 0) > coalesce(old.house_doc_version, 0) and new.house_doc_version > 0 then
    perform public.portal_notify_party(new.tenant_id, v_party, 'customer', 'hbl_issued',
      case when coalesce(old.house_doc_version, 0) = 0 then 'HBL issued for ' else 'New HBL version for ' end || v_ref,
      'House BL' || coalesce(' ' || new.hbl_no, '') || ' for ' || v_ref || ' is ' || case when coalesce(old.house_doc_version, 0) = 0 then 'issued.' else 'at version ' || new.house_doc_version || '.' end,
      '/documents');
  end if;
  if coalesce(new.arrival_notice_sent, false) and not coalesce(old.arrival_notice_sent, false) then
    perform public.portal_notify_party(new.tenant_id, v_party, 'customer', 'arrival_notice', 'Arrival notice for ' || v_ref,
      'The arrival notice for ' || v_ref || ' is on your portal.', '/documents');
  end if;
  if coalesce(new.do_issued, false) and not coalesce(old.do_issued, false) then
    perform public.portal_notify_party(new.tenant_id, v_party, 'customer', 'do_ready', 'Delivery order ready for ' || v_ref,
      'The delivery order for ' || v_ref || ' is ready.', '/documents');
  end if;
  if coalesce(new.departed, false) and not coalesce(old.departed, false) then
    perform public.portal_notify_party(new.tenant_id, v_party, 'customer', 'eta_changed', v_ref || ' has sailed',
      v_ref || ' has sailed' || coalesce(' on ' || new.vessel_name, '') || coalesce('. ETA ' || to_char(new.eta, 'DD Mon YYYY'), '') || '.', '/');
  elsif old.eta is not null and new.eta is distinct from old.eta then
    perform public.portal_notify_party(new.tenant_id, v_party, 'customer', 'eta_changed', 'New ETA for ' || v_ref,
      'The ETA for ' || v_ref || ' moved from ' || to_char(old.eta, 'DD Mon YYYY') || ' to ' || coalesce(to_char(new.eta, 'DD Mon YYYY'), 'not set') || '.', '/');
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.portal_new_thread(p_ref text, p_topic text, p_body text, p_files jsonb DEFAULT '[]'::jsonb, p_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_party uuid := public.portal_me_party(); v_agent uuid := public.portal_me_agent(); v_ship uuid; v_booking uuid;
        v_id uuid := coalesce(p_id, gen_random_uuid()); v_name text; v_files jsonb;
begin
  if v_party is null and v_agent is null then raise exception 'Portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if not public.portal_role_can('requests') then raise exception 'Your login cannot send requests. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_topic, ''))) < 2 then raise exception 'Say what the request is about.' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_body, ''))) < 1 then raise exception 'Write your message.' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.portal_threads where id = v_id) then raise exception 'Start the request again.' using errcode = 'unique_violation'; end if;
  if nullif(btrim(coalesce(p_ref, '')), '') is not null then
    if public.ff_rules_tenant(public.auth_tenant_id()) then  -- 1268: RKS and Kinetic look up freight shipments
      select x.id into v_ship from public.rks_portal_shipments() x where x.ref = btrim(p_ref);
    end if;
    if v_ship is null and not public.is_rks_tenant(public.auth_tenant_id()) then  -- Kinetic NVOCC and others: bookings
      select b.id into v_booking from public.bookings b
       where b.tenant_id = public.auth_tenant_id() and b.booking_ref = btrim(p_ref) and public.portal_can_see_booking(b.id) limit 1;
    end if;
    if v_ship is null and v_booking is null then raise exception 'That shipment was not found.' using errcode = 'no_data_found'; end if;
  end if;
  v_files := public.portal_thread_files(v_id, p_files);
  select coalesce(nullif(btrim(p.name), ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  insert into public.portal_threads (id, tenant_id, party_id, agent_id, portal_kind, ff_shipment_id, booking_id, topic, created_by)
  values (v_id, public.auth_tenant_id(), v_party, v_agent, public.portal_kind(), v_ship, v_booking, left(btrim(p_topic), 120), auth.uid());
  insert into public.portal_thread_messages (thread_id, tenant_id, author_user, author_name, from_portal, body, files)
  values (v_id, public.auth_tenant_id(), auth.uid(), v_name, true, left(btrim(p_body), 4000), v_files);
  return v_id;
end $function$;

create or replace function public.rks_portal_statement(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_party uuid := public.rks_portal_party(); v_t uuid := public.auth_tenant_id(); v_test boolean := public.rks_portal_is_test_login();
        v_from date := coalesce(p_from, date '2000-01-01'); v_to date := coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date);
        v_all jsonb; v_open numeric; p public.parties%rowtype;
begin
  if v_party is null or not public.portal_role_can('accounts') or public.is_rks_tenant(v_t) then return null; end if; -- 3332
  if v_to < v_from then raise exception 'The end date is before the start date.' using errcode = 'check_violation'; end if;
  select * into p from public.parties where id = v_party;
  with inv as (
    select i.id, i.doc_kind, i.currency, i.grand_total, i.paid_at, i.paid_amount,
           coalesce(i.invoice_date, i.created_at::date) d,
           coalesce(i.zoho_invoice_number, i.invoice_no, i.erp_ref, 'Document') ref,
           coalesce(i.total_inr, i.grand_total * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(nullif(i.fx_rate, 0), 1) end, 0) inr,
           f.ref booking
      from public.invoices i left join public.ff_shipments f on f.id = i.ff_shipment_id
     where i.tenant_id = v_t and i.type = 'AR' and i.party_id = v_party and i.published_to_portal
       and i.cancelled_at is null and i.deleted_at is null and (not coalesce(i.is_test, false) or v_test)
       and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void')
       and i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note')
       and not (i.doc_kind = 'Tax Invoice' and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id))
  ), rc as (
    select r.received_on, r.amount, r.tds_amount, inv.ref inv_ref, inv.booking, inv.currency inv_cur,
           case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end k
      from public.invoice_receipts r join inv on inv.id = r.invoice_id
     where r.voided_at is null and (not coalesce(r.is_test, false) or v_test)
       and not exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id)
  ), st (d, kind, ref, booking, currency, amount, debit, credit, sort) as (
    select inv.d, case inv.doc_kind when 'Tax Invoice' then 'Invoice' when 'Debit Note' then 'Debit note' else 'Credit note' end, inv.ref, inv.booking,
           inv.currency, inv.grand_total,
           case when inv.doc_kind = 'Credit Note' then 0 else round(inv.inr, 2) end,
           case when inv.doc_kind = 'Credit Note' then round(inv.inr, 2) else 0 end, 1
      from inv
    union all
    select rc.received_on, 'Payment received', 'Payment for ' || rc.inv_ref, rc.booking, rc.inv_cur, rc.amount, 0, round(rc.amount * rc.k, 2), 2
      from rc where rc.amount <> 0
    union all
    select rc.received_on, 'TDS deducted', 'TDS on ' || rc.inv_ref, rc.booking, rc.inv_cur, rc.tds_amount, 0, round(rc.tds_amount * rc.k, 2), 3
      from rc where coalesce(rc.tds_amount, 0) <> 0
    union all
    select inv.paid_at::date, 'Payment received', 'Payment for ' || inv.ref, inv.booking, inv.currency, coalesce(inv.paid_amount, inv.grand_total), 0,
           round(coalesce(inv.paid_amount, inv.grand_total) * case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end, 2), 2
      from inv
     where inv.doc_kind = 'Tax Invoice' and inv.paid_at is not null
       and not exists (select 1 from public.invoice_receipts r where r.invoice_id = inv.id and r.voided_at is null and (not coalesce(r.is_test, false) or v_test))
    union all
    select a.paid_on, 'Advance received', 'Advance', null, a.currency, a.amount, 0, round(a.amount_inr, 2), 4
      from public.party_advances a
     where a.tenant_id = v_t and a.party_id = v_party and a.voided_at is null and a.direction = 'Received'
  )
  select coalesce(jsonb_agg(jsonb_build_object('date', d, 'kind', kind, 'ref', ref, 'booking', booking, 'currency', currency, 'amount', amount,
                                               'debit', debit, 'credit', credit, 'sort', sort)), '[]'::jsonb)
    into v_all from st where d is not null;

  v_open := coalesce((select sum((e->>'debit')::numeric - (e->>'credit')::numeric) from jsonb_array_elements(v_all) e where (e->>'date')::date < v_from), 0)
          + case when p.opening_balance is not null and (p.opening_balance_date is null or p.opening_balance_date < v_from) then p.opening_balance else 0 end;
  return jsonb_build_object('party', coalesce(nullif(p.display_name, ''), p.legal_name), 'gstin', p.gstin,
    'company', (select t.name from public.tenants t where t.id = v_t),
    -- the letterhead for the PDF: company name, address and tax numbers only (no bank or internal settings)
    'company_block', (select jsonb_build_object('legal_name', cs.legal_name, 'address', cs.corporate_address, 'tel', cs.tel,
                                                'email', coalesce(cs.docs_email, cs.email), 'website', cs.website, 'gstin', cs.gstin, 'pan', cs.pan,
                                                'cin', cs.cin, 'registered_office', cs.registered_office, 'tagline', cs.tagline)
                        from public.company_settings cs where cs.tenant_id = v_t),
    'from', v_from, 'to', v_to, 'opening', round(v_open, 2),
    'rows', coalesce((select jsonb_agg(e - 'sort' order by (e->>'date')::date, (e->>'sort')::int, e->>'ref') from jsonb_array_elements(v_all) e
                       where (e->>'date')::date between v_from and v_to), '[]'::jsonb));
end $function$;

create or replace function public.rks_portal_detention()
returns table (ref text, container_no text, size_type text, discharged_on date, returned_on date, free_days integer, free_ends_on date,
               days_used integer, days_left integer, over_days integer, amount numeric, currency text, risk text, risk_rank integer)
language sql stable security definer set search_path to 'public' as $function$
  select d.ref, d.container_no, d.size_type, d.discharged_on, d.returned_on, d.free_days, d.free_ends_on, d.days_used, d.days_left,
         d.over_days, case when public.portal_role_can('accounts') then d.expected end, d.currency, d.risk, d.risk_rank
    from public._detention_rows(public.auth_tenant_id(), public.rks_portal_is_test_login()) d
    join public.ff_shipments s on s.id = d.ff_id
   where public.rks_portal_party() is not null
     and d.container_no is not null
     and not s.is_consol_parent
     and public.rks_portal_party() in (public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text))
   order by d.risk_rank, d.free_ends_on nulls last, d.ref, d.container_no
$function$;
-- why a document waits: a stand-in, as the real one reads the Lifecycle (tested on the real one in rks-on-erp-db.sql)
create or replace function public.release_blocked_reason(p_booking uuid, p_ff uuid) returns text language sql stable security definer set search_path to 'public' as $$ select 'Payment is pending on an invoice'::text /* the real one asks public.unpaid_release_invoices(p_booking, null) and public.unpaid_release_invoices(p_booking, p_ff) */ $$;

CREATE OR REPLACE FUNCTION public.rks_portal_documents()
 RETURNS TABLE(id uuid, booking_ref text, slot text, version integer, file_name text, published_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select d.id, s.ref, d.slot, d.version, d.file_name, d.uploaded_at
    from public.ff_doc_files d
    join public.rks_portal_shipments() s on s.id = d.ff_shipment_id
   where d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded' and public._rks_portal_slot_mine(d.slot)
   order by d.uploaded_at desc
$function$;
-- the older invoice list, and what an invoice is for (stand-in: by the letter in its number)
create function public._rks_invoice_kinds(p uuid) returns text[] language sql stable as $$ select array[case when i.invoice_no like '%L%' then 'local' else 'freight' end] from public.invoices i where i.id = p $$;
alter table public.invoices add if not exists subtotal numeric, add if not exists status text;
CREATE OR REPLACE FUNCTION public.portal_my_invoices()
 RETURNS TABLE(id uuid, invoice_no text, invoice_date date, due_date date, total_inr numeric, subtotal numeric, grand_total numeric, currency text, status text, doc_kind text, published_to_portal boolean, has_pdf boolean, has_receipt boolean, paid_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select i.id, coalesce(i.zoho_invoice_number, i.invoice_no), i.invoice_date, i.due_date, i.total_inr, i.subtotal, i.grand_total,
         coalesce(i.currency, 'INR'), i.status, i.doc_kind, coalesce(i.published_to_portal, false), i.pdf_path is not null,
         i.receipt_path is not null, i.paid_at
    from public.invoices i
   where i.id in (select public._portal_invoice_ids())
   order by i.invoice_date desc nulls last
$function$
;
