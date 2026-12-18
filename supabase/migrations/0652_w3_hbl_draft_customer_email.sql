-- 0652 (W3, Siddharth 11 Dec): when staff send an HBL draft to the customer portal, the booking party's portal logins get an email
-- from system@rks-global.com. Same as 0650's rks_send_hbl_draft_to_portal plus the mail. The mail goes to notification_outbox as 'Queued'
-- with provider 'off:system@rks-global.com', like the arrival notice (0504): no sender is connected, so nothing is sent yet.
-- One mail per new review only (sending the same draft again while it waits does not mail twice). Not applied by W3; apply after 0650.
create or replace function public.rks_send_hbl_draft_to_portal(p_file uuid) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare f public.ff_doc_files%rowtype; v_me text; v_id uuid; v_t uuid := public.auth_tenant_id(); s public.ff_shipments%rowtype; u record; v_n int := 0;
begin
  select * into f from public.ff_doc_files where id = p_file and tenant_id = v_t and deleted_at is null;
  if not found then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
  if f.slot <> 'HBL_DRAFT' then raise exception 'Only an HBL draft goes to the customer for approval.' using errcode = 'restrict_violation'; end if;
  if f.status = 'Superseded' then raise exception 'A superseded version cannot be sent. Send the newest HBL draft.' using errcode = 'restrict_violation'; end if;
  perform public.set_ff_doc_portal(p_file, true);
  select id into v_id from public.ff_hbl_draft_reviews where doc_file_id = p_file and status = 'Waiting';
  if v_id is not null then return v_id; end if;
  select coalesce(name, email) into v_me from public.profiles where id = auth.uid();
  update public.ff_hbl_draft_reviews set status = 'Withdrawn', withdrawn_at = now(), withdrawn_by_name = coalesce(v_me, 'Staff')
   where ff_shipment_id = f.ff_shipment_id and tenant_id = v_t and status = 'Waiting';
  insert into public.ff_hbl_draft_reviews (tenant_id, ff_shipment_id, doc_file_id, version, sent_by, sent_by_name)
  values (v_t, f.ff_shipment_id, f.id, f.version, auth.uid(), coalesce(v_me, 'Staff'))
  returning id into v_id;

  -- 0652: email the booking party's portal logins that a draft waits for them. Queued only, from the agreed sender; nothing is sent
  -- until a mail sender is switched on. With no portal login that has an email, one 'Skipped' row says why.
  select * into s from public.ff_shipments where id = f.ff_shipment_id;
  for u in select distinct pa.user_id, nullif(trim(p.email), '') as email
             from public.portal_accounts pa join public.profiles p on p.id = pa.user_id
            where pa.tenant_id = v_t and pa.kind = 'customer' and nullif(trim(p.email), '') is not null
              and pa.party_id in (public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text)) loop
    insert into public.notification_outbox (tenant_id, event_type, channel, recipient, recipient_user, subject, body, entity_type, entity_id, status, provider)
    values (v_t, 'hbl_draft_sent', 'email', u.email, u.user_id,
            'HBL draft for ' || coalesce(s.ref, 'your booking') || ' is ready for your approval',
            'Dear customer,' || E'\n\n' || 'The draft house bill of lading (version ' || f.version || ') for booking ' || coalesce(s.ref, '')
              || coalesce(' (' || s.port_of_loading || ' to ' || s.destination || ')', '') || ' is ready for you to check.' || E'\n\n'
              || 'Please sign in to the RKS customer portal and open HBL drafts to approve it or tell us what to correct.' || E'\n\n'
              || 'RKS Global Logistics',
            'ff_hbl_draft_reviews', v_id::text, 'Queued', 'off:system@rks-global.com');
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    insert into public.notification_outbox (tenant_id, event_type, channel, recipient, subject, body, entity_type, entity_id, status, provider, last_error)
    values (v_t, 'hbl_draft_sent', 'email', null, 'HBL draft for ' || coalesce(s.ref, 'your booking') || ' is ready for your approval',
            'No portal login with an email for the booking party.', 'ff_hbl_draft_reviews', v_id::text, 'Skipped', 'off:system@rks-global.com',
            'The booking party has no portal login with an email.');
  end if;
  return v_id;
end $$;
revoke all on function public.rks_send_hbl_draft_to_portal(uuid) from public, anon;
grant execute on function public.rks_send_hbl_draft_to_portal(uuid) to authenticated;
