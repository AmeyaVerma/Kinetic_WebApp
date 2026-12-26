-- "Email staff when a request or booking request arrives." (spec v2, portal)
--
-- Each new booking request, document request and BL draft submission queues a
-- message for every Admin and Approver of the company, so a request does not
-- sit unseen. As with every notification here it is only a row in the outbox;
-- nothing is sent until a provider is connected.

create or replace function public.notify_decision_makers(
  p_tenant uuid, p_event text, p_subject text, p_body text, p_entity_type text, p_entity_id text
)
returns void
language plpgsql security definer set search_path to 'public'
as $fn$
declare
  v_user uuid;
begin
  for v_user in
    select m.user_id from public.memberships m
      join public.profiles p on p.id = m.user_id
     where m.tenant_id = p_tenant
       and (m.role = 'admin' or m.is_approver)
       and p.status = 'Active'
  loop
    perform public.enqueue_notification(p_tenant, p_event, v_user, p_subject, p_body, p_entity_type, p_entity_id);
  end loop;
end
$fn$;

revoke all on function public.notify_decision_makers(uuid, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.notify_new_booking_request()
returns trigger
language plpgsql security definer set search_path to 'public'
as $fn$
begin
  perform public.notify_decision_makers(
    new.tenant_id, 'staff.booking_request', 'New booking request',
    'A booking request from ' || coalesce((select display_name from public.parties where id = new.party_id), 'a portal user')
      || ' is waiting for approval: ' || coalesce(new.payload ->> 'pol', '—') || ' to ' || coalesce(new.payload ->> 'pod', '—') || '.',
    'booking_request', new.id::text);
  return new;
end
$fn$;
drop trigger if exists booking_requests_notify_staff on public.booking_requests;
create trigger booking_requests_notify_staff
after insert on public.booking_requests
for each row execute function public.notify_new_booking_request();

create or replace function public.notify_new_document_request()
returns trigger
language plpgsql security definer set search_path to 'public'
as $fn$
begin
  perform public.notify_decision_makers(
    new.tenant_id, 'staff.document_request', 'New document request',
    'A ' || new.doc_type || ' request for ' || coalesce((select booking_ref from public.bookings where id = new.booking_id), 'a booking')
      || ' is waiting for approval.',
    'document_request', new.id::text);
  return new;
end
$fn$;
drop trigger if exists document_requests_notify_staff on public.document_requests;
create trigger document_requests_notify_staff
after insert on public.document_requests
for each row execute function public.notify_new_document_request();

create or replace function public.notify_new_bl_draft_inputs()
returns trigger
language plpgsql security definer set search_path to 'public'
as $fn$
begin
  perform public.notify_decision_makers(
    new.tenant_id, 'staff.bl_draft_inputs', 'New BL draft inputs',
    'BL draft inputs for ' || coalesce((select booking_ref from public.bookings where id = new.booking_id), 'a booking')
      || ' are waiting for approval.',
    'bl_draft_inputs', new.id::text);
  return new;
end
$fn$;
drop trigger if exists bl_draft_inputs_notify_staff on public.bl_draft_inputs;
create trigger bl_draft_inputs_notify_staff
after insert on public.bl_draft_inputs
for each row execute function public.notify_new_bl_draft_inputs();
