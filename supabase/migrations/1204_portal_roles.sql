-- 1204 Portal roles inside a company (docs/PORTAL_PLAN.md; pack section 4, "Portal roles inside a company").
--
--   Admin       everything on the portal, plus asking for logins for colleagues (staff approve) and HBL drafts
--   Operations  bookings, documents, requests, HBL drafts (Kinetic agent: boxes, gate moves, BL requests)
--   Accounts    invoices and payments (agent: statements) and requests
--   Gate moves  Kinetic agent only: boxes at the port and recording gate moves
--   Viewer      looks only
-- Booker (0134) becomes Operations. "Booker" stays allowed in the check so an older screen that still sends it keeps
-- working, and every rule treats it as Operations.
-- portal_role() (0134) now reads the role in the signed-in company only (it read any company's row before).
-- portal_role_can(area) is the one rule every portal write asks; staff logins always pass it.
-- The HBL draft functions (0650) and the Kinetic portal writes (1010) are copied with the role check added.
-- Needs 1200. Apply on a Supabase branch first and run 1204_proof.sql.

alter table public.portal_accounts drop constraint if exists portal_accounts_portal_role_check;
alter table public.portal_login_requests drop constraint if exists portal_login_requests_portal_role_check;
update public.portal_accounts set portal_role = 'Operations' where portal_role = 'Booker';
update public.portal_login_requests set portal_role = 'Operations' where portal_role = 'Booker';
alter table public.portal_accounts add constraint portal_accounts_portal_role_check
  check (portal_role in ('Admin', 'Operations', 'Accounts', 'Gate moves', 'Viewer', 'Booker'));
alter table public.portal_login_requests add constraint portal_login_requests_portal_role_check
  check (portal_role in ('Admin', 'Operations', 'Accounts', 'Gate moves', 'Viewer', 'Booker'));
alter table public.portal_login_requests alter column portal_role set default 'Operations';
-- Gate moves is for agents only.
alter table public.portal_accounts drop constraint if exists portal_accounts_gate_moves_agent;
alter table public.portal_accounts add constraint portal_accounts_gate_moves_agent check (portal_role <> 'Gate moves' or kind = 'agent') not valid;
alter table public.portal_login_requests drop constraint if exists portal_login_requests_gate_moves_agent;
alter table public.portal_login_requests add constraint portal_login_requests_gate_moves_agent check (portal_role <> 'Gate moves' or agent_id is not null) not valid;

create or replace function public.portal_role() returns text
language sql stable security definer set search_path to 'public' as $$
  select pa.portal_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id() limit 1
$$;
revoke all on function public.portal_role() from public, anon;
grant execute on function public.portal_role() to authenticated;

-- p_area: admin, operations, accounts, gate, requests (anything else: false). A staff login (no portal kind) passes.
create or replace function public.portal_role_can(p_area text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select case
    when public.portal_kind() is null then true
    else case p_area
      when 'admin'      then coalesce(public.portal_role(), 'Admin') = 'Admin'
      when 'operations' then coalesce(public.portal_role(), 'Admin') in ('Admin', 'Operations', 'Booker')
      when 'accounts'   then coalesce(public.portal_role(), 'Admin') in ('Admin', 'Accounts')
      when 'gate'       then coalesce(public.portal_role(), 'Admin') in ('Admin', 'Operations', 'Booker', 'Gate moves')
      when 'requests'   then coalesce(public.portal_role(), 'Admin') in ('Admin', 'Operations', 'Booker', 'Accounts')
      else false end
  end
$$;
revoke all on function public.portal_role_can(text) from public, anon;
grant execute on function public.portal_role_can(text) to authenticated;

create or replace function public.portal_role_require(p_area text) returns void
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.portal_role_can(p_area) then
    raise exception '%', case p_area
      when 'accounts' then 'Your login cannot do this. Invoices, payments and statements are for your Admin or Accounts logins.'
      when 'gate' then 'Your login cannot record gate moves. Ask your company Admin.'
      when 'admin' then 'Only your company Admin can do this.'
      else 'Your login cannot do this. Ask your company Admin.' end
      using errcode = 'insufficient_privilege';
  end if;
end $$;
revoke all on function public.portal_role_require(text) from public, anon;
grant execute on function public.portal_role_require(text) to authenticated;

-- Which area a Kinetic portal request type (1010) belongs to.
create or replace function public.portal_request_area(p_type text) returns text language sql immutable as $$
  select case
    when p_type in ('gate_event', 'survey') then 'gate'
    when p_type in ('waiver', 'payment_proof', 'soa_dispute', 'soa_confirm') then 'accounts'
    else 'operations' end $$;

-- The 0134 trigger blocked a Viewer; it now asks the role rule for each table.
create or replace function public.guard_portal_viewer() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.portal_kind() is not null then
    perform public.portal_role_require(case when tg_table_name = 'booking_messages' then 'requests' else 'operations' end);
  end if;
  return new;
end $$;
revoke all on function public.guard_portal_viewer() from public, anon, authenticated;

-- Admin asks for colleagues' logins (0134 policy kept: portal_role() = 'Admin').


-- 0650 HBL drafts: Admin and Operations answer (Booker is the old name for Operations).
create or replace function public.rks_portal_hbl_drafts()
returns table (id uuid, booking_ref text, pol text, pod text, version integer, file_name text, sent_at timestamptz, status text,
               decided_at timestamptz, decided_by_name text, correction text, can_open boolean, can_answer boolean)
language plpgsql stable security definer set search_path to 'public' as $$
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
end $$;

revoke all on function public.rks_portal_hbl_drafts() from public, anon;
grant execute on function public.rks_portal_hbl_drafts() to authenticated;

create or replace function public.rks_portal_decide_hbl_draft(p_review uuid, p_approve boolean, p_correction text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r public.ff_hbl_draft_reviews%rowtype; f public.ff_shipments%rowtype; v_role text; v_name text; v_party text; v_note text;
        v_title text; v_body text; u record;
begin
  if coalesce(public.portal_kind(), '') <> 'customer' then raise exception 'Only the customer can answer an HBL draft.' using errcode = 'insufficient_privilege'; end if;
  select pa.portal_role into v_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id();
  if coalesce(v_role, 'Admin') not in ('Admin', 'Operations', 'Booker') then raise exception 'Your login cannot answer HBL drafts. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  select * into r from public.ff_hbl_draft_reviews where id = p_review and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.rks_portal_owns_ff(r.ff_shipment_id) then raise exception 'That draft was not found.' using errcode = 'no_data_found'; end if;
  if r.status <> 'Waiting' then raise exception 'This draft has already been answered or was taken back.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.ff_doc_files d where d.id = r.doc_file_id and d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then
    raise exception 'This draft is no longer on the portal.' using errcode = 'restrict_violation';
  end if;
  v_note := nullif(btrim(coalesce(p_correction, '')), '');
  if not p_approve and (v_note is null or length(v_note) < 3) then raise exception 'Type what needs correcting.' using errcode = 'check_violation'; end if;
  if v_note is not null and length(v_note) > 2000 then raise exception 'Keep the correction under 2000 characters.' using errcode = 'check_violation'; end if;
  select coalesce(p.name, p.email) into v_name from public.profiles p where p.id = auth.uid();
  select coalesce(p.display_name, p.legal_name) into v_party from public.parties p where p.id = public.portal_party_id();
  update public.ff_hbl_draft_reviews
     set status = case when p_approve then 'Approved' else 'Correction' end, decided_at = now(), decided_by = auth.uid(),
         decided_by_name = coalesce(v_name, 'Customer'), decided_by_party = v_party, correction = case when p_approve then null else v_note end
   where id = r.id;

  select * into f from public.ff_shipments where id = r.ff_shipment_id;
  v_title := case when p_approve then 'HBL draft approved by customer: ' else 'HBL draft correction from customer: ' end || coalesce(f.ref, '');
  v_body := coalesce(v_name, 'Customer') || coalesce(' (' || v_party || ')', '') || ' · version ' || r.version
            || case when p_approve then ' approved.' else ': ' || left(v_note, 300) end;
  for u in select distinct m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
            where m.tenant_id = r.tenant_id and coalesce(p.status, 'Active') = 'Active'
              and (m.role in ('admin', 'documentation') or m.user_id = r.sent_by) loop
    insert into public.notifications (tenant_id, user_id, type, title, body, link)
    values (r.tenant_id, u.user_id, 'hbl_draft_review', v_title, v_body, '/freight/' || r.ff_shipment_id || '?tab=documents');
  end loop;
end $$;

revoke all on function public.rks_portal_decide_hbl_draft(uuid, boolean, text) from public, anon;
grant execute on function public.rks_portal_decide_hbl_draft(uuid, boolean, text) to authenticated;

-- 1010 Kinetic portal writes: every request type checks the role first (copied from 1010, one line added).

create or replace function public.kl_portal_request(p_type text, p_booking uuid, p_payload jsonb, p_entity text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_kind text := public.kl_portal_check(); v_ref text; v_id uuid; v_p jsonb; v_who text;
begin
  perform public.portal_role_require(public.portal_request_area(p_type));
  if not public.kl_portal_request_allowed(v_kind, p_type) then raise exception 'Request type % is not open to the % portal', p_type, v_kind; end if;
  if p_booking is not null and not public.portal_can_see_booking(p_booking) then raise exception 'Booking not found' using errcode = '42501'; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then raise exception 'Payload must be an object'; end if;
  if pg_column_size(p_payload) > 50000 then raise exception 'Request too large; send the file name, not the file'; end if;
  if p_type in ('bl_approve', 'do_request', 'si', 'vgm') and p_booking is not null and exists (
       select 1 from public.approvals a where a.entity_type = 'portal_' || p_type and a.booking_id = p_booking and a.status = 'Pending') then
    raise exception 'This request is already waiting for Kinetic.';
  end if;
  select booking_ref into v_ref from public.bookings where id = p_booking;
  v_p := public.kl_portal_clean(p_payload)
         || jsonb_build_object('portal_kind', v_kind, 'party_id', public.portal_party_id(), 'agent_id', public.portal_agent_id());
  -- the plain name, so the shared approvals guard lets the portal user withdraw their own request
  v_who := coalesce((select name from public.profiles where id = auth.uid()), 'Portal user');
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (public.auth_tenant_id(), 'portal_' || p_type, coalesce(p_entity, p_booking::text, gen_random_uuid()::text), p_booking, v_ref,
          initcap(replace(p_type, '_', ' ')) || ' from the ' || v_kind || ' portal' || coalesce(' on ' || v_ref, '')
            || coalesce(': ' || left(nullif(trim(v_p->>'note'), ''), 160), ''),
          v_who, 'Pending', v_p)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.kl_portal_request_booking(p_payload jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_kind text := public.kl_portal_check(); v_id uuid; v_p jsonb := public.kl_portal_clean(p_payload);
begin
  perform public.portal_role_require('operations');
  if coalesce(trim(v_p->>'pol'), '') = '' or coalesce(trim(v_p->>'pod'), '') = '' then raise exception 'Choose the load port and the discharge port.'; end if;
  if coalesce(nullif(v_p->>'containerQty', '')::int, 0) < 1 then raise exception 'Say how many boxes.'; end if;
  if coalesce(trim(v_p->>'commodity'), '') = '' then raise exception 'Say what the cargo is.'; end if;
  -- the fields approve_booking_request reads: packages is required on a booking, the gross weight is boxes x weight per box
  v_p := v_p || jsonb_build_object('module', 'nvocc', 'packages', coalesce(nullif(v_p->>'packages', ''), '0'),
                                   'grossWeightKg', coalesce(nullif(v_p->>'grossWeightKg', ''),
                                     ((nullif(v_p->>'weightPerBoxKg', '')::numeric) * (v_p->>'containerQty')::int)::text));
  insert into public.booking_requests (tenant_id, requested_by_user, party_id, agent_id, status, payload, created_at)
  values (public.auth_tenant_id(), auth.uid(), public.portal_party_id(), public.portal_agent_id(), 'Submitted', v_p, now())
  returning id into v_id;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (public.auth_tenant_id(), 'booking_request', v_id::text, null,
          'Booking request from the ' || v_kind || ' portal: ' || coalesce(v_p->>'containerQty', '?') || ' x ' || coalesce(v_p->>'containerType', 'box')
            || ', ' || (v_p->>'pol') || ' to ' || (v_p->>'pod'),
          coalesce((select name from public.profiles where id = auth.uid()), 'Portal user'), 'Pending',
          jsonb_build_object('bookingRequestId', v_id, 'kl_portal', true, 'portal_kind', v_kind));
  return v_id;
end $$;

create or replace function public.kl_agent_answer_line(p_line uuid, p_agreed boolean, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  perform public.portal_role_require('accounts');
  perform public.kl_portal_check('agent');
  select l.id, l.agent_says, l.booking_id, s.ref into r from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id
   where l.id = p_line and s.agent_id = public.portal_agent_id() and s.tenant_id = public.auth_tenant_id();
  if not found then raise exception 'Line not found' using errcode = '42501'; end if;
  perform public.kl_settlement_agent_answer(p_line, p_agreed, p_note);
  if p_agreed then
    update public.approvals set status = 'Rejected', reject_reason = 'Withdrawn by the agent'
     where entity_type = 'portal_soa_dispute' and entity_id = p_line::text and status = 'Pending' and requested_by_user = auth.uid();
  elsif not exists (select 1 from public.approvals a where a.entity_type = 'portal_soa_dispute' and a.entity_id = p_line::text and a.status = 'Pending') then
    perform public.kl_portal_request('soa_dispute', null,
      jsonb_build_object('settlement_line_id', p_line, 'statement', r.ref, 'note', trim(p_note)), p_line::text);
  end if;
end $$;

create or replace function public.kl_agent_dispute_note(p_line uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.portal_role_require('accounts');
  perform public.kl_portal_check('agent');
  if coalesce(trim(p_note), '') = '' then raise exception 'Type the note.'; end if;
  update public.kl_settlement_lines l set dispute_note = concat_ws(E'\n', l.dispute_note, trim(p_note))
    from public.kl_settlements s
   where l.id = p_line and s.id = l.settlement_id and s.agent_id = public.portal_agent_id() and s.tenant_id = public.auth_tenant_id()
     and s.status = 'sent' and l.agent_says = 'disputed';
  if not found then raise exception 'Only an open dispute can take a note.'; end if;
  update public.approvals set payload = payload || jsonb_build_object('note', left(trim(p_note), 2000))
   where entity_type = 'portal_soa_dispute' and entity_id = p_line::text and status = 'Pending';
end $$;
