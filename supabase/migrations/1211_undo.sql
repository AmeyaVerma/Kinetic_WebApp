-- Undo for 1211: puts enqueue_notification back as it was before 1211 and removes what 1211 added. Run only if 1211 must come off.
drop trigger if exists portal_hbl_draft_sent on public.ff_hbl_draft_reviews;
drop trigger if exists portal_ff_events on public.ff_shipments;
drop trigger if exists portal_booking_eta on public.bookings;
drop trigger if exists portal_booking_document on public.booking_documents;
drop trigger if exists portal_request_decided on public.approvals;
drop function if exists public.tg_portal_hbl_draft_sent(), public.tg_portal_ff_events(), public.tg_portal_booking_eta(), public.tg_portal_booking_document(), public.tg_portal_request_decided(), public.portal_send_reminders(date), public.portal_notify_booking(uuid, uuid, uuid, text, text, text, text, text), public.portal_link_for(uuid, uuid, text);
CREATE OR REPLACE FUNCTION public.enqueue_notification(p_tenant uuid, p_event text, p_user uuid, p_subject text, p_body text, p_entity_type text, p_entity_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_email text;
begin
  select email into v_email from public.profiles where id = p_user;
  insert into public.notification_outbox
    (tenant_id, event_type, recipient, recipient_user, subject, body, entity_type, entity_id, status)
  values
    (p_tenant, p_event, nullif(trim(v_email), ''), p_user, p_subject, p_body, p_entity_type, p_entity_id,
     case when coalesce(trim(v_email), '') = '' then 'Skipped' else 'Queued' end);
end
$function$

;
