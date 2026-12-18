-- 1211 Portal email events, the rest of the section 10 table (portal pack). PREPARED, NOT APPLIED.
-- Builds on 1207 (portal_notify, portal_notify_party, toggles, company senders). Nothing here sends mail: rows land in
-- notification_outbox as Queued (or Skipped while a company has no sender) for the sender service, which is a DEV step.
--
--   * Older triggers (0116 uploads, booking requests, invoices, BL drafts, document requests) already wrote a plain
--     outbox row through enqueue_notification, with no bell, no per-type toggle and no company sender. For a portal
--     login that call now goes through portal_notify with the pack's type, so the login gets one bell row and at most
--     one mail, in the company's name. Staff recipients are untouched.
--       booking request approved/rejected -> booking_update; upload accepted/rejected -> upload_decided;
--       invoice published -> invoice_published; invoice paid -> payment_confirmed; BL draft -> hbl_draft;
--       document request ready -> hbl_issued, other document request steps -> booking_update.
--   * New events:
--       RKS HBL draft sent for review (ff_hbl_draft_reviews, Waiting)               -> hbl_draft, customer
--       RKS HBL issued or new version (ff_shipments.house_doc_version goes up)      -> hbl_issued, customer
--       RKS arrival notice / DO (ff_shipments.arrival_notice_sent / do_issued)     -> arrival_notice / do_ready, customer
--       ETA changed or vessel sailed (bookings eta, shipped_on_board; ff_shipments eta, departed)
--                                                                                   -> eta_changed, customer and POD agent
--       Kinetic booking document attached (booking_documents): HBL -> hbl_issued, arrival notice -> arrival_notice
--         (customer and POD agent), DO -> do_ready (customer only, pack table)
--       A portal request decided on Approvals (payload portal_kind / party_id / agent_id): gate move -> gate_move,
--         BL change -> bl_change, others -> booking_update. Statements, payment proofs and account requests are left
--         out: their own events cover them.
--       Invoice due in 3 days / overdue -> invoice_due, from portal_send_reminders(), once per invoice per step.
--   * Not wired here: box free days (needs kl_box_clock, which runs only for a signed-in login, so a nightly job
--     cannot call it), "document asked from you" (no table holds a staff ask to a portal login yet), statement ready
--     (open decision Q2), portal invite and password reset (Supabase Auth mails, set in the dashboard).
--   * portal_send_reminders() is not scheduled. Scheduling it (pg_cron, once a day) is a DEV step after mail works.
-- Apply on a Supabase branch first and run 1211_proof.sql.

-- Where a link lands: agents live under /agent, customers at the root (KlPortal routes).
create or replace function public.portal_link_for(p_tenant uuid, p_user uuid, p_page text) returns text
language sql stable security definer set search_path to 'public' as $function$
  select case when exists (select 1 from public.portal_accounts pa where pa.user_id = p_user and pa.tenant_id = p_tenant and pa.kind = 'agent')
              then '/agent' || case when coalesce(p_page, '') = '' then '' else '/' || p_page end
              else '/' || coalesce(p_page, '') end
$function$;
revoke all on function public.portal_link_for(uuid, uuid, text) from public, anon, authenticated;

-- The older outbox writer: portal logins now go through portal_notify. Staff mail is as before.
create or replace function public.enqueue_notification(p_tenant uuid, p_event text, p_user uuid, p_subject text, p_body text,
                                                       p_entity_type text, p_entity_id text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_email text; v_type text; v_page text;
begin
  if p_user is not null and exists (select 1 from public.portal_accounts pa where pa.user_id = p_user and pa.tenant_id = p_tenant) then
    select t, pg into v_type, v_page from (values
      ('booking_request.',  'booking_update',    'bookings/new'),
      ('customer_upload.',  'upload_decided',    'documents'),
      ('invoice.published', 'invoice_published', 'invoices'),
      ('invoice.paid',      'payment_confirmed', 'invoices'),
      ('bl_draft.',         'hbl_draft',         'documents'),
      ('document_request.ready_to_download', 'hbl_issued', 'documents'),
      ('document_request.', 'booking_update',    'documents'),
      ('approval.',         null,                null)          -- decisions on portal requests: tg_portal_request_decided
    ) m(prefix, t, pg)
     where p_event = m.prefix or (right(m.prefix, 1) = '.' and p_event like m.prefix || '%')
     order by length(m.prefix) desc limit 1;
    if not found then v_type := 'booking_update'; v_page := ''; end if;
    if v_type is null then return; end if;
    -- customers have no /bookings/new page; their booking news opens My bookings
    if v_page = 'bookings/new' and not exists (select 1 from public.portal_accounts pa where pa.user_id = p_user and pa.tenant_id = p_tenant and pa.kind = 'agent') then
      v_page := '';
    end if;
    perform public.portal_notify(p_tenant, p_user, v_type, p_subject, p_body, public.portal_link_for(p_tenant, p_user, v_page));
    return;
  end if;
  select email into v_email from public.profiles where id = p_user;
  insert into public.notification_outbox
    (tenant_id, event_type, recipient, recipient_user, subject, body, entity_type, entity_id, status)
  values
    (p_tenant, p_event, nullif(trim(v_email), ''), p_user, p_subject, p_body, p_entity_type, p_entity_id,
     case when coalesce(trim(v_email), '') = '' then 'Skipped' else 'Queued' end);
end $function$;

-- Every login of a party and of an agent office, each with its own link.
create or replace function public.portal_notify_booking(p_tenant uuid, p_party uuid, p_agent uuid, p_type text, p_title text, p_body text,
                                                        p_customer_page text, p_agent_page text)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if p_party is not null then
    perform public.portal_notify_party(p_tenant, p_party, 'customer', p_type, p_title, p_body, '/' || coalesce(p_customer_page, ''));
  end if;
  if p_agent is not null and p_agent_page is not null then
    perform public.portal_notify_party(p_tenant, p_agent, 'agent', p_type, p_title, p_body, '/agent' || case when p_agent_page = '' then '' else '/' || p_agent_page end);
  end if;
end $function$;
revoke all on function public.portal_notify_booking(uuid, uuid, uuid, text, text, text, text, text) from public, anon, authenticated;

-- RKS: HBL draft sent for review ------------------------------------------------------------------------------------------
create or replace function public.tg_portal_hbl_draft_sent() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare f record;
begin
  if new.status <> 'Waiting' or (tg_op = 'UPDATE' and old.status = 'Waiting') then return new; end if;
  select x.ref, x.hbl_no, coalesce(x.booking_party_id, public.try_uuid(x.customer_id)) party into f from public.ff_shipments x where x.id = new.ff_shipment_id;
  if f.party is null then return new; end if;
  perform public.portal_notify_party(new.tenant_id, f.party, 'customer', 'hbl_draft',
    'HBL draft ready for ' || coalesce(f.ref, 'your shipment'),
    'Version ' || new.version || ' of the house BL draft for ' || coalesce(f.ref, 'your shipment') || ' is ready. Approve it or ask for a correction.',
    '/documents');
  return new;
end $function$;
drop trigger if exists portal_hbl_draft_sent on public.ff_hbl_draft_reviews;
create trigger portal_hbl_draft_sent after insert or update of status on public.ff_hbl_draft_reviews
  for each row execute function public.tg_portal_hbl_draft_sent();

-- RKS: HBL issued, arrival notice, DO, ETA, sailed -------------------------------------------------------------------------
create or replace function public.tg_portal_ff_events() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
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
drop trigger if exists portal_ff_events on public.ff_shipments;
create trigger portal_ff_events after update of house_doc_version, arrival_notice_sent, do_issued, departed, eta on public.ff_shipments
  for each row execute function public.tg_portal_ff_events();

-- Kinetic: ETA changed or sailed on a booking -----------------------------------------------------------------------------
create or replace function public.tg_portal_booking_eta() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v_party uuid := public.try_uuid(new.booking_party_id); v_ref text := coalesce(new.booking_ref, 'your booking');
begin
  if coalesce(new.cancelled, false) or coalesce(new.voided, false) or coalesce(new.is_test, false) then return new; end if;
  if new.shipped_on_board is not null and old.shipped_on_board is null then
    perform public.portal_notify_booking(new.tenant_id, v_party, new.pod_agent_id, 'eta_changed', v_ref || ' has sailed',
      v_ref || ' has sailed' || coalesce(' on ' || new.vessel_name, '') || coalesce('. ETA ' || to_char(new.eta, 'DD Mon YYYY'), '') || '.', '', '');
  elsif old.eta is not null and new.eta is distinct from old.eta then
    perform public.portal_notify_booking(new.tenant_id, v_party, new.pod_agent_id, 'eta_changed', 'New ETA for ' || v_ref,
      'The ETA for ' || v_ref || ' moved from ' || to_char(old.eta, 'DD Mon YYYY') || ' to ' || coalesce(to_char(new.eta, 'DD Mon YYYY'), 'not set') || '.', '', '');
  end if;
  return new;
end $function$;
drop trigger if exists portal_booking_eta on public.bookings;
create trigger portal_booking_eta after update of eta, shipped_on_board on public.bookings
  for each row execute function public.tg_portal_booking_eta();

-- Kinetic: a document attached to a booking --------------------------------------------------------------------------------
create or replace function public.tg_portal_booking_document() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare b record; v_type text; v_kind text := upper(coalesce(new.doc_type, ''));
begin
  v_type := case when v_kind in ('HBL', 'BL', 'HOUSE_BL') then 'hbl_issued'
                 when v_kind in ('AN', 'ARRIVAL_NOTICE') then 'arrival_notice'
                 when v_kind in ('DO', 'DELIVERY_ORDER') then 'do_ready' end;
  if v_type is null or new.storage_path is null then return new; end if;
  select x.booking_ref, public.try_uuid(x.booking_party_id) party, x.pod_agent_id, x.is_test into b from public.bookings x where x.id = new.booking_id;
  if not found or coalesce(b.is_test, false) then return new; end if;
  perform public.portal_notify_booking(new.tenant_id, b.party, case when v_type = 'do_ready' then null else b.pod_agent_id end, v_type,
    case v_type when 'hbl_issued' then 'HBL for ' when 'arrival_notice' then 'Arrival notice for ' else 'Delivery order ready for ' end || coalesce(b.booking_ref, 'your booking'),
    case v_type when 'hbl_issued' then 'The house BL' when 'arrival_notice' then 'The arrival notice' else 'The delivery order' end
      || ' for ' || coalesce(b.booking_ref, 'your booking') || ' is on your portal.',
    'documents', 'documents');
  return new;
end $function$;
drop trigger if exists portal_booking_document on public.booking_documents;
create trigger portal_booking_document after insert on public.booking_documents
  for each row execute function public.tg_portal_booking_document();

-- A portal request decided on Approvals ----------------------------------------------------------------------------------
create or replace function public.tg_portal_request_decided() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v_kind text := new.payload->>'portal_kind'; v_type text; v_what text; v_page text;
begin
  if not (old.status = 'Pending' and new.status in ('Approved', 'Rejected')) then return new; end if;
  if new.entity_type not like 'portal\_%' or v_kind not in ('customer', 'agent') then return new; end if;
  if new.entity_type in ('portal_soa_confirm', 'portal_soa_dispute', 'portal_payment_proof', 'portal_account') then return new; end if;
  v_type := case when new.entity_type in ('portal_gate_event', 'portal_survey') then 'gate_move'
                 when new.entity_type ~ '(^portal_bl_|^portal_hbl|_bl_|bl_change)' then 'bl_change'
                 else 'booking_update' end;
  v_what := initcap(replace(substr(new.entity_type, 8), '_', ' ')) || coalesce(' on ' || new.entity_ref, '');
  v_page := case v_type when 'gate_move' then 'gate-moves' when 'bl_change' then 'bl-requests' else '' end;
  perform public.portal_notify_party(new.tenant_id,
    case when v_kind = 'agent' then public.try_uuid(new.payload->>'agent_id') else public.try_uuid(new.payload->>'party_id') end, v_kind, v_type,
    v_what || ' ' || lower(new.status),
    v_what || ' was ' || lower(new.status) || case when new.status = 'Rejected' and coalesce(new.reject_reason, '') <> '' then ': ' || new.reject_reason else '.' end,
    case when v_kind = 'agent' then '/agent' || case when v_page = '' then '' else '/' || v_page end else '/' end);
  return new;
end $function$;
drop trigger if exists portal_request_decided on public.approvals;
create trigger portal_request_decided after update of status on public.approvals
  for each row execute function public.tg_portal_request_decided();

-- Invoice due in 3 days, or overdue: one bell row and mail per invoice per step. Not scheduled (DEV step). ---------------
create or replace function public.portal_send_reminders(p_today date default null) returns integer
language plpgsql security definer set search_path to 'public' as $function$
declare i record; v_today date := coalesce(p_today, (now() at time zone 'Asia/Kolkata')::date); v_step text; v_link text; n int := 0; u record;
begin
  -- staff or the service role only
  if auth.uid() is not null and not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  for i in select x.* from public.invoices x
            where x.published_to_portal and x.paid_at is null and x.due_date is not null and x.party_id is not null
              and x.deleted_at is null and x.cancelled_at is null and coalesce(x.is_test, false) = false
              and coalesce(x.status, '') not in ('Cancelled', 'Void', 'Draft', 'Paid')
              and x.due_date <= v_today + 3 loop
    v_step := case when i.due_date < v_today then 'overdue' when i.due_date = v_today + 3 then 'soon' end;
    if v_step is null then continue; end if;
    v_link := '/invoices#' || i.id || '-' || v_step;
    for u in select pa.user_id from public.portal_accounts pa
              where pa.tenant_id = i.tenant_id and pa.kind = 'customer' and pa.party_id = i.party_id loop
      if exists (select 1 from public.notifications nn where nn.user_id = u.user_id and nn.type = 'invoice_due' and nn.link = v_link) then continue; end if;
      perform public.portal_notify(i.tenant_id, u.user_id, 'invoice_due',
        case v_step when 'soon' then 'Invoice ' else 'Overdue: invoice ' end || coalesce(i.zoho_invoice_id, i.invoice_no, ''),
        'Invoice ' || coalesce(i.zoho_invoice_id, i.invoice_no, '') || case v_step when 'soon' then ' is due on ' else ' was due on ' end
          || to_char(i.due_date, 'DD Mon YYYY') || '.',
        v_link);
      n := n + 1;
    end loop;
  end loop;
  return n;
end $function$;
revoke all on function public.portal_send_reminders(date) from public, anon, authenticated;
