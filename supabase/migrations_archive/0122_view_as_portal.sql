-- "View as": a read-only view of exactly what one customer or agent sees, for
-- support (spec v2). "It records who viewed which account and when, and staff
-- cannot submit, pay or approve anything while viewing as someone."
--
-- One server function returns the picture, so it cannot drift from what the
-- portal shows: it applies the same rules the portal's row-level security
-- applies (a customer sees bookings where their party is the booking party, an
-- agent where they are the POD agent or created the request; only PUBLISHED
-- invoices; shared messages but never internal notes). It writes the audit row
-- itself, before returning anything, and refuses if it cannot. It returns
-- data only -- there is nothing in it to submit, pay or approve with.

alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check
  check (action in (
    'INSERT', 'UPDATE', 'DELETE',
    'BL_SIGNED', 'SIGNING_PIN_SET', 'SIGNING_PIN_FAILED', 'SIGNING_LOCKED_OUT',
    'DOCUMENT_DOWNLOADED', 'VIEW_AS'
  ));

create or replace function public.view_as_portal(p_account uuid)
returns jsonb
language plpgsql security definer set search_path to 'public'
as $fn$
declare
  v_acc  public.portal_accounts%rowtype;
  v_who  text;
  v_bk   uuid[];
  v_out  jsonb;
begin
  if not public.is_staff() then
    raise exception 'Only staff can view a portal account.' using errcode = 'insufficient_privilege';
  end if;

  select * into v_acc from public.portal_accounts
   where id = p_account and tenant_id = public.auth_tenant_id();
  if not found then
    raise exception 'That portal account does not exist.' using errcode = 'no_data_found';
  end if;

  select name into v_who from public.profiles where id = auth.uid();

  -- Recorded first. If the record cannot be written, nothing is shown.
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
  values (v_acc.tenant_id, 'portal_accounts', v_acc.id, 'VIEW_AS', auth.uid(), public.auth_role(),
          jsonb_build_object('viewer', v_who, 'account_user', v_acc.user_id, 'kind', v_acc.kind));

  select coalesce(array_agg(b.id), '{}') into v_bk
    from public.bookings b
   where b.tenant_id = v_acc.tenant_id
     and ((v_acc.kind = 'customer' and b.booking_party_id = v_acc.party_id::text)
          or (v_acc.kind = 'agent' and (
                b.pod_agent_id = v_acc.agent_id
                or exists (select 1 from public.booking_requests r where r.booking_id = b.id and r.agent_id = v_acc.agent_id))));

  select jsonb_build_object(
    'account', jsonb_build_object(
      'kind', v_acc.kind,
      'name', coalesce((select display_name from public.parties where id = v_acc.party_id),
                       (select name from public.agents where id = v_acc.agent_id)),
      'login', (select email from public.profiles where id = v_acc.user_id)),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'ref', b.booking_ref, 'pol', b.pol, 'pod', b.pod,
                 'vessel', b.vessel_name, 'etd', b.etd, 'eta', b.eta, 'cancelled', b.cancelled) order by b.created_at desc)
                 from public.bookings b where b.id = any (v_bk)), '[]'::jsonb),
    'invoices', case when v_acc.kind = 'customer' then coalesce((select jsonb_agg(jsonb_build_object(
                 'no', coalesce(i.zoho_invoice_id, i.invoice_no), 'amount', coalesce(i.subtotal, i.total_inr), 'currency', i.currency,
                 'status', i.status, 'paid', i.paid_at is not null, 'booking', (select booking_ref from public.bookings where id = i.booking_id)) order by i.created_at desc)
                 from public.invoices i where i.party_id = v_acc.party_id and i.tenant_id = v_acc.tenant_id and i.published_to_portal), '[]'::jsonb)
                else '[]'::jsonb end,
    'document_requests', coalesce((select jsonb_agg(jsonb_build_object('doc', d.doc_type, 'status', d.status,
                 'booking', (select booking_ref from public.bookings where id = d.booking_id), 'created', d.created_at) order by d.created_at desc)
                 from public.document_requests d where d.requested_by_user = v_acc.user_id), '[]'::jsonb),
    'booking_requests', coalesce((select jsonb_agg(jsonb_build_object('status', r.status, 'pol', r.payload ->> 'pol', 'pod', r.payload ->> 'pod',
                 'cargo', r.payload ->> 'commodity', 'created', r.created_at) order by r.created_at desc)
                 from public.booking_requests r where r.requested_by_user = v_acc.user_id), '[]'::jsonb),
    'bl_drafts', coalesce((select jsonb_agg(jsonb_build_object('status', x.status,
                 'booking', (select booking_ref from public.bookings where id = x.booking_id), 'created', x.created_at) order by x.created_at desc)
                 from public.bl_draft_inputs x where x.requested_by_user = v_acc.user_id), '[]'::jsonb),
    'uploads', coalesce((select jsonb_agg(jsonb_build_object('doc', u.doc_type, 'version', u.version, 'status', u.status,
                 'file', u.file_name, 'booking', (select booking_ref from public.bookings where id = u.booking_id)) order by u.created_at desc)
                 from public.customer_uploads u where u.uploader_user = v_acc.user_id), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('booking', (select booking_ref from public.bookings where id = m.booking_id),
                 'author', m.author_name, 'body', m.body, 'created', m.created_at) order by m.created_at desc)
                 from (select * from public.booking_messages where booking_id = any (v_bk) and not internal
                        order by created_at desc limit 50) m), '[]'::jsonb),
    'logins', coalesce((select jsonb_agg(jsonb_build_object('at', l.signed_in_at, 'ip', l.ip) order by l.signed_in_at desc)
                 from (select * from public.login_history where user_id = v_acc.user_id order by signed_in_at desc limit 10) l), '[]'::jsonb)
  ) into v_out;

  return v_out;
end
$fn$;
