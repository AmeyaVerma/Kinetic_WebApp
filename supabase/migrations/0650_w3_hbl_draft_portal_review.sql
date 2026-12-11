-- 0650 (W3, wave 2): HBL draft approval in the customer portal. Not applied by W3: Ameya applies it (after 0625).
-- Staff press "Send to customer portal" on an HBL draft in Documents. The draft becomes visible on the portal and a review opens (Waiting).
-- The booking party's portal login (Admin or Booker, not Viewer) sees it and either Approves it or types a Correction.
-- The review keeps who decided and when; staff get a bell notification (type hbl_draft_review); History shows each step (0651).
-- Customer approval is a record only: the staff "Compare and approve" on the HBL draft row is unchanged and separate.
-- The portal never reads ff_shipments or ff_doc_files directly: it goes through the security definer functions below, scoped by
-- portal_party_id() against the booking party. The file link is signed by the portal-download function (hbl_draft_review_id).

create table if not exists public.ff_hbl_draft_reviews (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  doc_file_id uuid not null references public.ff_doc_files(id) on delete cascade,
  version integer not null,
  sent_at timestamptz not null default now(),
  sent_by uuid,
  sent_by_name text,
  status text not null default 'Waiting' check (status in ('Waiting', 'Approved', 'Correction', 'Withdrawn')),
  decided_at timestamptz,
  decided_by uuid,
  decided_by_name text,
  decided_by_party text,
  correction text check (correction is null or length(correction) <= 2000),
  withdrawn_at timestamptz,
  withdrawn_by_name text
);
create index if not exists ff_hbl_draft_reviews_ff_idx on public.ff_hbl_draft_reviews (ff_shipment_id, sent_at desc);
create unique index if not exists ff_hbl_draft_reviews_one_open on public.ff_hbl_draft_reviews (doc_file_id) where status = 'Waiting';
alter table public.ff_hbl_draft_reviews enable row level security;
drop policy if exists "staff read hbl draft reviews" on public.ff_hbl_draft_reviews;
create policy "staff read hbl draft reviews" on public.ff_hbl_draft_reviews for select
  using (tenant_id = public.auth_tenant_id() and public.auth_role() not in ('customer', 'agent') and (select public.can_read_ff()));
-- no insert, update or delete policy: rows are written only by the functions below

-- Staff: send an HBL draft to the customer portal. set_ff_doc_portal keeps its own tick check (rb.documents.share_portal.use).
-- Any earlier review still Waiting on this booking (an older draft version) is withdrawn, so the customer only answers the newest.
create or replace function public.rks_send_hbl_draft_to_portal(p_file uuid) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare f public.ff_doc_files%rowtype; v_me text; v_id uuid; v_t uuid := public.auth_tenant_id();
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
  return v_id;
end $$;
revoke all on function public.rks_send_hbl_draft_to_portal(uuid) from public, anon;
grant execute on function public.rks_send_hbl_draft_to_portal(uuid) to authenticated;

-- Staff: take the HBL draft off the portal; a review still Waiting on it is withdrawn (decided ones stay as they are).
create or replace function public.rks_hide_hbl_draft_from_portal(p_file uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_t uuid := public.auth_tenant_id();
begin
  perform public.set_ff_doc_portal(p_file, false);
  select coalesce(name, email) into v_me from public.profiles where id = auth.uid();
  update public.ff_hbl_draft_reviews set status = 'Withdrawn', withdrawn_at = now(), withdrawn_by_name = coalesce(v_me, 'Staff')
   where doc_file_id = p_file and tenant_id = v_t and status = 'Waiting';
end $$;
revoke all on function public.rks_hide_hbl_draft_from_portal(uuid) from public, anon;
grant execute on function public.rks_hide_hbl_draft_from_portal(uuid) to authenticated;

-- Staff: the reviews of one booking, newest first (Documents tab).
create or replace function public.rks_hbl_draft_reviews(p_ff uuid)
returns table (id uuid, doc_file_id uuid, version integer, sent_at timestamptz, sent_by_name text, status text,
               decided_at timestamptz, decided_by_name text, decided_by_party text, correction text, withdrawn_at timestamptz, withdrawn_by_name text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if public.auth_role() in ('customer', 'agent') or not public.can_read_ff() then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  return query
  select r.id, r.doc_file_id, r.version, r.sent_at, r.sent_by_name, r.status, r.decided_at, r.decided_by_name, r.decided_by_party,
         r.correction, r.withdrawn_at, r.withdrawn_by_name
    from public.ff_hbl_draft_reviews r
   where r.ff_shipment_id = p_ff and r.tenant_id = v_t
   order by r.sent_at desc;
end $$;
revoke all on function public.rks_hbl_draft_reviews(uuid) from public, anon;
grant execute on function public.rks_hbl_draft_reviews(uuid) to authenticated;

-- Is this booking the signed-in portal customer's? (booking party, or the older customer_id that holds the same party id)
create or replace function public.rks_portal_owns_ff(p_ff uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.portal_kind() = 'customer', false) and exists (
    select 1 from public.ff_shipments f
     where f.id = p_ff and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null
       and public.portal_party_id() is not null
       and public.portal_party_id() in (public.try_uuid(f.booking_party_id::text), public.try_uuid(f.customer_id::text)))
$$;
revoke all on function public.rks_portal_owns_ff(uuid) from public, anon;
grant execute on function public.rks_portal_owns_ff(uuid) to authenticated;

-- Portal: the HBL drafts sent to this customer (not withdrawn ones), newest first. can_answer is false for a Viewer login.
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
         (r.status = 'Waiting' and coalesce(v_role, 'Admin') in ('Admin', 'Booker'))
    from public.ff_hbl_draft_reviews r
    join public.ff_shipments f on f.id = r.ff_shipment_id
    join public.ff_doc_files d on d.id = r.doc_file_id
   where r.tenant_id = public.auth_tenant_id() and r.status <> 'Withdrawn' and public.rks_portal_owns_ff(r.ff_shipment_id)
   order by r.sent_at desc;
end $$;
revoke all on function public.rks_portal_hbl_drafts() from public, anon;
grant execute on function public.rks_portal_hbl_drafts() to authenticated;

-- Portal: where the draft file is, for the portal-download function to sign (it reads this with the caller's own token).
create or replace function public.rks_portal_hbl_draft_file(p_review uuid)
returns table (tenant_id uuid, storage_path text, file_name text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  return query
  select r.tenant_id, d.storage_path, d.file_name
    from public.ff_hbl_draft_reviews r join public.ff_doc_files d on d.id = r.doc_file_id
   where r.id = p_review and r.tenant_id = public.auth_tenant_id() and r.status <> 'Withdrawn'
     and d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded'
     and public.rks_portal_owns_ff(r.ff_shipment_id);
end $$;
revoke all on function public.rks_portal_hbl_draft_file(uuid) from public, anon;
grant execute on function public.rks_portal_hbl_draft_file(uuid) to authenticated;

-- Portal: Approve, or send a Correction (text required). Records who and when; tells staff on the bell:
-- Admin and Documentation members, and whoever sent the draft.
create or replace function public.rks_portal_decide_hbl_draft(p_review uuid, p_approve boolean, p_correction text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r public.ff_hbl_draft_reviews%rowtype; f public.ff_shipments%rowtype; v_role text; v_name text; v_party text; v_note text;
        v_title text; v_body text; u record;
begin
  if coalesce(public.portal_kind(), '') <> 'customer' then raise exception 'Only the customer can answer an HBL draft.' using errcode = 'insufficient_privilege'; end if;
  select pa.portal_role into v_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id();
  if coalesce(v_role, 'Admin') not in ('Admin', 'Booker') then raise exception 'Your login is view-only. Ask your company Admin for Booker access.' using errcode = 'insufficient_privilege'; end if;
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
