-- A second run stops here and changes nothing; 3820_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3820 and signature = '(done)') then raise exception '3820 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3820 (docs/KINETIC_PORTAL_RULES.md, 26 Dec 2026): documents and BL drafts of Kinetic NVOCC bookings for the customer. After 3812. Nothing changes for anybody until 3830 turns the rules on; RKS and Fedrex never.
-- 1. BL copy, arrival notice, DO and BL drafts reach the customer only when staff press "Send to customer". A DO only when the DO rule lets it out.
-- 2. The customer's answer on a BL draft counts at once. A correction is possible until the BL is issued and takes back the Admin's approval too, until a new draft is sent.
-- 3. A House BL goes to an Admin, and is issued, only when the customer approved the draft as it now stands, or confirmed it on mail.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
insert into public._functions_before (migration, signature, body)
select 3820, 'public.' || p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('_kl_portal_docs', '_kl_portal_doc_file', '_kl_portal_drafts', '_kl_portal_decide_draft') on conflict do nothing;

-- ---------- helpers
create or replace function public._kl_portal_on(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$ select public.kl_tenant(p_tenant) and public._portal_rules_on(p_tenant) $$;
comment on function public._kl_portal_on(uuid) is '3820: Kinetic, and its customer portal rules are on';

-- the signed-in customer's own NVOCC bookings: only where they are the booking party
create or replace function public._kl_portal_mine() returns setof uuid language sql stable security definer set search_path to 'public' as $$
  select b.id from public.bookings b
   where public.rks_portal_party() is not null and b.tenant_id = public.auth_tenant_id() and public._kl_portal_on(b.tenant_id) and b.module = 'nvocc' and not coalesce(b.voided, false)
     and (not coalesce(b.is_test, false) or public.rks_portal_is_test_login()) and public.try_uuid(b.booking_party_id) = public.rks_portal_party() $$;

create or replace function public._kl_bl_issued(p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.bls l where l.booking_id = p_booking and l.role = 'House' and l.status in ('Issued', 'Released')) $$;

-- a fingerprint of what the customer reads on the draft. Left out, because they are filled in later: the BL type, the shipped on board and sailing dates, free days, the delivery agent and the party addresses
create or replace function public._kl_draft_text(p_booking uuid, p_fields jsonb) returns text language sql stable security definer set search_path to 'public' as $$
  select md5(concat_ws('|', (case when jsonb_typeof(p_fields -> 'bl_edits') = 'object' then (p_fields -> 'bl_edits') - array['shippedOnBoard', 'deliveryAgent'] else '{}' end)::text,
    (select jsonb_build_object('a', b.shipper, 'b', b.consignee, 'c', b.notify_party, 'd', b.vessel_name, 'e', b.voyage_no, 'f', b.pol, 'g', b.pod, 'h', b.final_place_of_discharge, 'i', b.port_of_receipt, 'j', b.pre_carriage_by, 'k', b.freight_terms,
        'm', (select jsonb_agg(jsonb_build_array(c ->> 'containerNo', c ->> 'containerType', c ->> 'sealNo', c ->> 'grossWeight', c ->> 'netWeight', c ->> 'noOfPkgs') order by n)
                from jsonb_array_elements(case when jsonb_typeof(b.container_details) = 'array' then b.container_details else '[]' end) with ordinality x(c, n)),
        'n', b.container_nos, 'o', b.container_type, 'p', b.container_qty, 'q', b.cargo_description, 'r', b.commodity, 's', b.packages, 't', b.package_type, 'u', b.gross_weight_kg, 'v', b.net_weight_kg, 'w', b.measurement_m3, 'aa', b.transhipment,
        'ab', (select jsonb_agg((select jsonb_object_agg(k.key, k.value) from jsonb_each(case when jsonb_typeof(g) = 'object' then g else '{}' end) k where k.key !~* '(etd|eta|planned|cutoff|gate|terminal|date|id$|at$)') order by n)
                from jsonb_array_elements(case when jsonb_typeof(b.vessel_legs) = 'array' then b.vessel_legs else '[]' end) with ordinality x(g, n) where n > 1), -- the first ship is d and e
        'ae', b.consignee_to_order, 'af', b.notify_same_as_consignee, 'bb', b.seal_no, -- bb to bd as in the Admin's stamp (3720): also printed
        'bc', (select jsonb_agg(jsonb_build_array(upper(c.container_no), c.size, c.container_type) order by upper(c.container_no), c.id) from public.containers c where c.tenant_id = b.tenant_id and upper(c.container_no) in (
                 select upper(trim(x ->> 'containerNo')) from jsonb_array_elements(case when jsonb_typeof(b.container_details) = 'array' then b.container_details else '[]' end) x union select upper(trim(x)) from unnest(b.container_nos) x)),
        'bd', (select jsonb_agg(p.name order by n) from jsonb_array_elements(case when jsonb_typeof(b.vessel_legs) = 'array' then b.vessel_legs else '[]' end) with ordinality x(l, n) join public.sea_ports p on p.id::text = x.l ->> 'portId' where n > 1))::text from public.bookings b where b.id = p_booking),
    (select string_agg(concat_ws(':', h.hs_code, h.cargo_description), ';' order by h.sort_order, h.id) from public.booking_hs_lines h where h.booking_id = p_booking))) $$;
create or replace function public._kl_draft_stamp(p_bl uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select public._kl_draft_text(l.booking_id, l.current_fields) from public.bls l where l.id = p_bl $$;

-- null = the customer is fine with this House BL as it stands
create or replace function public._kl_bl_customer_text(p_bl uuid, p_booking uuid, p_fields jsonb) returns text language sql stable security definer set search_path to 'public' as $$
  select case when d.status is distinct from 'Approved' then 'The customer has not approved the draft yet. Send it, or tick Customer confirmed on mail.'
              when d.text_stamp is distinct from public._kl_draft_text(p_booking, p_fields) then 'The BL was changed after the customer approved it. Send a new draft.' end
    from (select 1) one left join lateral (select x.status, x.text_stamp from public.kl_portal_docs x where x.bl_id = p_bl and x.slot = 'HBL_DRAFT' and x.withdrawn_at is null order by x.version desc limit 1) d on true $$;
create or replace function public._kl_bl_customer_ok(p_bl uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select case when l.role = 'House' and public._kl_portal_on(l.tenant_id) then public._kl_bl_customer_text(l.id, l.booking_id, l.current_fields) end from public.bls l where l.id = p_bl $$;

-- the BL's own mark follows the draft. An open hazardous cargo question keeps the mark back, never the customer's answer
create or replace function public._kl_bl_mark(p_bl uuid, p_mark text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update public.bls set lifecycle = p_mark where id = p_bl and status = 'Draft' and lifecycle is distinct from p_mark;
exception when restrict_violation then null;
end $$;

-- the customer's yes is gone, so the Admin's, given or asked for, does not count any more, and our signature that went on with it (3720) neither: the customer comes first
create or replace function public._kl_bl_unapprove(p_bl uuid, p_why text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not exists (select 1 from public.bls l where l.id = p_bl and l.status = 'Draft') then return; end if; -- an issued BL keeps what it was issued on
  delete from public.kl_bl_signoffs where bl_id = p_bl;
  perform set_config('app.kl_portal_answers', '1', true);
  update public.approvals set status = 'Rejected', reject_reason = p_why, decided_at = now(),
         decided_by = case when public.portal_kind() = 'customer' then 'Customer' else (select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = auth.uid()) end where entity_type = 'bl_draft_to_real' and entity_id = p_bl::text and status = 'Pending';
  perform set_config('app.kl_portal_answers', '', true);
end $$;
select pg_temp.swap(3820, 'public.guard_approval_decision()', $a$    if auth.uid() is null or new.entity_type = $a$,
  $b$    if auth.uid() is null or coalesce(current_setting('app.kl_portal_answers', true), '') = '1' -- 3820: the draft was sent again or corrected by the customer, or the DO they asked for was sent
         and (old.entity_type = 'bl_draft_to_real' and new.status = 'Rejected' or old.entity_type = 'portal_do_request' and new.status = 'Approved')
       or new.entity_type = $b$);

-- ---------- staff
create or replace function public.kl_portal_doc_send(p_id uuid, p_booking uuid, p_slot text, p_bl uuid, p_file_name text, p_path text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare b record; l public.bls%rowtype; v_t uuid := public.auth_tenant_id(); v_me text; v_ver int; v text; v_party uuid; v_what text; v_stamp text; v_bl uuid;
begin
  if not public.can_write_documents() or public._portal_fenced() then raise exception 'You do not have access to documents. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  if not public._kl_portal_on(v_t) then raise exception 'The customer portal is not switched on yet.' using errcode = 'restrict_violation'; end if;
  if p_slot is null or p_slot not in ('HBL_DRAFT', 'HBL', 'CAN', 'DO') then raise exception 'This paper does not go to the customer.' using errcode = 'restrict_violation'; end if;
  if p_slot = 'DO' and not (public.is_admin() or public.can('kl.do_desk.use')) then raise exception 'You do not have access to the DO desk.' using errcode = 'insufficient_privilege'; end if;
  select x.id, x.booking_ref, x.direction, x.booking_party_id, x.is_test, x.cancelled, x.voided into b from public.bookings x where x.id = p_booking and x.tenant_id = v_t and x.module = 'nvocc' for update;
  if not found then raise exception 'Booking not found.' using errcode = 'no_data_found'; end if;
  if coalesce(b.cancelled, false) or coalesce(b.voided, false) then raise exception 'The booking is cancelled.' using errcode = 'restrict_violation'; end if;
  v_party := public.try_uuid(b.booking_party_id);
  if v_party is null and p_slot <> 'HBL_DRAFT' then raise exception 'Choose the booking party first. The customer sees only bookings where they are the booking party.' using errcode = 'restrict_violation'; end if;
  if p_id is null or p_path is distinct from v_t::text || '/portal-docs/' || p_booking::text || '/' || p_id::text || '.pdf' or not exists (select 1 from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = p_path) then
    raise exception 'The file did not finish uploading. Press Send to customer again.' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.kl_portal_docs x where x.id = p_id) then raise exception 'This file was sent already.' using errcode = 'unique_violation'; end if;
  if p_slot in ('HBL_DRAFT', 'HBL') then
    select * into l from public.bls x where x.id = p_bl and x.booking_id = p_booking and x.tenant_id = v_t and x.role = 'House' for update;
    if not found then raise exception 'That House BL does not exist.' using errcode = 'no_data_found'; end if;
    v_bl := l.id;
    if p_slot = 'HBL_DRAFT' and l.status <> 'Draft' then raise exception 'This BL is already %. A draft goes to the customer before that.', lower(l.status) using errcode = 'restrict_violation'; end if;
    if p_slot = 'HBL' and l.status not in ('Issued', 'Released') then raise exception 'The BL is not issued yet.' using errcode = 'restrict_violation'; end if;
    if p_slot = 'HBL' and exists (select 1 from public.bl_amendments x where x.bl_id = l.id and x.status = 'Approved') then raise exception 'This BL is being amended. Re-issue it first, then send the new copy.' using errcode = 'restrict_violation'; end if;
  end if;
  if p_slot = 'CAN' and b.direction is distinct from 'Import' then raise exception 'An arrival notice is for import bookings.' using errcode = 'restrict_violation'; end if;
  if p_slot = 'DO' then
    v := public.kl_do_problem(p_booking);
    if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
    if not exists (select 1 from public.kl_delivery_orders d where d.booking_id = p_booking and d.voided_at is null) then raise exception 'Issue the DO on the DO desk first.' using errcode = 'restrict_violation'; end if;
  end if;
  select coalesce(nullif(btrim(name), ''), email, 'Staff') into v_me from public.profiles where id = auth.uid();
  select coalesce(max(x.version), 0) + 1 into v_ver from public.kl_portal_docs x where x.booking_id = p_booking and x.slot = p_slot;
  if p_slot = 'HBL_DRAFT' then
    update public.kl_portal_docs set status = 'Withdrawn', withdrawn_at = now(), withdrawn_by_name = v_me where bl_id = v_bl and slot = 'HBL_DRAFT' and withdrawn_at is null and status = 'Waiting';
    -- an approval of an earlier draft ends here too, or taking this one back would bring it to life again
    update public.kl_portal_docs set withdrawn_at = now(), withdrawn_by_name = v_me where bl_id = v_bl and slot = 'HBL_DRAFT' and withdrawn_at is null and status = 'Approved';
    v_stamp := public._kl_draft_text(l.booking_id, l.current_fields);
  else
    update public.kl_portal_docs set withdrawn_at = now(), withdrawn_by_name = v_me where booking_id = p_booking and slot = p_slot and withdrawn_at is null and bl_id is not distinct from v_bl;
  end if;
  insert into public.kl_portal_docs (id, tenant_id, booking_id, bl_id, slot, version, file_name, storage_path, text_stamp, sent_by, sent_by_name, status)
  values (p_id, v_t, p_booking, v_bl, p_slot, v_ver, left(coalesce(nullif(btrim(p_file_name), ''), p_slot || '.pdf'), 200), p_path, v_stamp, auth.uid(), v_me, case when p_slot = 'HBL_DRAFT' then 'Waiting' end);
  if p_slot = 'HBL_DRAFT' then
    perform public._kl_bl_mark(v_bl, 'Awaiting approval');
    perform public._kl_bl_unapprove(v_bl, 'A new draft was sent to the customer.');
  elsif p_slot = 'DO' then
    perform set_config('app.kl_portal_answers', '1', true);
    update public.approvals set status = 'Approved', decided_at = now(), decided_by = v_me where entity_type = 'portal_do_request' and booking_id = p_booking and tenant_id = v_t and status = 'Pending';
    perform set_config('app.kl_portal_answers', '', true);
  end if;
  if v_party is not null and not coalesce(b.is_test, false) then
    v_what := case p_slot when 'HBL_DRAFT' then 'BL draft' when 'HBL' then 'BL' when 'CAN' then 'Arrival notice' else 'Delivery order' end;
    perform public.portal_notify_party(v_t, v_party, 'customer', case p_slot when 'HBL_DRAFT' then 'hbl_draft' when 'HBL' then 'hbl_issued' when 'CAN' then 'arrival_notice' else 'do_ready' end,
      v_what || ' for ' || b.booking_ref, case when p_slot = 'HBL_DRAFT' then 'The BL draft for ' || b.booking_ref || ' is ready. Approve it, or tell us what to correct.'
        else 'The ' || case p_slot when 'HBL' then 'BL' else lower(v_what) end || ' for ' || b.booking_ref || ' is on your portal.' end, case when p_slot = 'HBL_DRAFT' then '/hbl-drafts' else '/documents' end);
  end if;
  return p_id;
end $$;

create or replace function public.kl_portal_doc_hide(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare d public.kl_portal_docs%rowtype; v_me text; v_new boolean;
begin
  if not public.can_write_documents() or public._portal_fenced() then raise exception 'You do not have access to documents. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.kl_portal_docs where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That document was not found.' using errcode = 'no_data_found'; end if;
  if d.slot = 'DO' and not (public.is_admin() or public.can('kl.do_desk.use')) then raise exception 'You do not have access to the DO desk.' using errcode = 'insufficient_privilege'; end if;
  if d.withdrawn_at is not null then return; end if;
  if d.status = 'Correction' then raise exception 'The customer asked for a correction. Send a new draft.' using errcode = 'restrict_violation'; end if;
  select coalesce(nullif(btrim(name), ''), email, 'Staff') into v_me from public.profiles where id = auth.uid();
  v_new := not exists (select 1 from public.kl_portal_docs x where x.bl_id = d.bl_id and x.slot = 'HBL_DRAFT' and x.withdrawn_at is null and x.version > d.version);
  update public.kl_portal_docs set withdrawn_at = now(), withdrawn_by_name = v_me, status = case when status = 'Waiting' then 'Withdrawn' else status end where id = d.id;
  if d.slot = 'HBL_DRAFT' and v_new then perform public._kl_bl_mark(d.bl_id, 'Draft'); perform public._kl_bl_unapprove(d.bl_id, 'The draft was taken back from the customer.'); end if;
end $$;

create or replace function public.kl_portal_docs_staff(p_booking uuid)
returns table(id uuid, bl_id uuid, slot text, version integer, file_name text, storage_path text, sent_at timestamptz, sent_by_name text, withdrawn_at timestamptz, status text, decided_at timestamptz, decided_by_name text, correction text, decided_via text, recorded_by_name text, stale boolean)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
begin
  if public._portal_fenced() or not (public.can_read_nvocc() or public.can_write_documents() or public.can('kl.do_desk.use')) then raise exception 'Not allowed' using errcode = 'insufficient_privilege'; end if;
  return query select d.id, d.bl_id, d.slot, d.version, d.file_name, d.storage_path, d.sent_at, d.sent_by_name, d.withdrawn_at, d.status, d.decided_at, d.decided_by_name, d.correction, d.decided_via, d.recorded_by_name,
         d.slot = 'HBL_DRAFT' and d.withdrawn_at is null and l.status = 'Draft' and d.text_stamp is distinct from public._kl_draft_text(l.booking_id, l.current_fields)
    from public.kl_portal_docs d left join public.bls l on l.id = d.bl_id
   where d.booking_id = p_booking and d.tenant_id = public.auth_tenant_id() order by d.sent_at desc, d.version desc;
end $$;

create or replace function public.kl_bl_draft_mail_tick(p_doc uuid, p_confirmed boolean) returns void language plpgsql security definer set search_path to 'public' as $$
declare d public.kl_portal_docs%rowtype; l public.bls%rowtype; v_me text; v_now text; v_party text;
begin
  if not public.can_write_documents() or public._portal_fenced() then raise exception 'You do not have access to documents. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  if not public._kl_portal_on(public.auth_tenant_id()) then raise exception 'The customer portal is not switched on yet.' using errcode = 'restrict_violation'; end if;
  perform 1 from public.bookings b where b.id = (select x.booking_id from public.kl_portal_docs x where x.id = p_doc) and b.tenant_id = public.auth_tenant_id() for update; -- in the same order as sending
  select * into d from public.kl_portal_docs where id = p_doc and tenant_id = public.auth_tenant_id() and slot = 'HBL_DRAFT' for update;
  if not found then raise exception 'That draft was not found.' using errcode = 'no_data_found'; end if;
  if d.withdrawn_at is not null or exists (select 1 from public.kl_portal_docs x where x.bl_id = d.bl_id and x.slot = 'HBL_DRAFT' and x.withdrawn_at is null and x.version > d.version) then raise exception 'There is a newer draft. Tick that one.' using errcode = 'restrict_violation'; end if;
  select * into l from public.bls where id = d.bl_id for update;
  if l.status <> 'Draft' then raise exception 'This BL is already %.', lower(l.status) using errcode = 'restrict_violation'; end if;
  select coalesce(nullif(btrim(name), ''), email, 'Staff') into v_me from public.profiles where id = auth.uid();
  v_now := public._kl_draft_text(l.booking_id, l.current_fields);
  if coalesce(p_confirmed, false) then
    if d.status = 'Correction' then raise exception 'The customer asked for a correction on this draft. Send the corrected draft first.' using errcode = 'restrict_violation'; end if;
    if d.status = 'Approved' and d.text_stamp is not distinct from v_now then return; end if;
    select b.booking_party_name into v_party from public.bookings b where b.id = d.booking_id;
    -- the customer confirmed the BL as it stands now, also when it was changed after the draft went out
    update public.kl_portal_docs set status = 'Approved', decided_at = now(), decided_by = auth.uid(), decided_by_name = coalesce(nullif(btrim(v_party), ''), 'Customer'), correction = null, decided_via = 'Mail', recorded_by_name = v_me, text_stamp = v_now where id = d.id;
    perform public._kl_bl_mark(d.bl_id, 'Approved');
  else
    if d.status is distinct from 'Approved' or d.decided_via is distinct from 'Mail' then raise exception 'There is no mail tick to take off.' using errcode = 'restrict_violation'; end if;
    update public.kl_portal_docs set status = 'Waiting', decided_at = null, decided_by = null, decided_by_name = null, decided_via = null, recorded_by_name = null where id = d.id;
    perform public._kl_bl_mark(d.bl_id, 'Awaiting approval');
    perform public._kl_bl_unapprove(d.bl_id, 'The customer''s confirmation on mail was taken off.');
  end if;
end $$;

drop trigger if exists kl_portal_docs_audit on public.kl_portal_docs;
create trigger kl_portal_docs_audit after insert or update or delete on public.kl_portal_docs for each row execute function public.audit_row_change();
-- the DO desk saves the DO copy too, and NVOCC staff open what was sent
drop policy if exists "portal docs insert do desk" on storage.objects;
create policy "portal docs insert do desk" on storage.objects for insert to authenticated with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'portal-docs' and (select public.can('kl.do_desk.use')));
drop policy if exists "portal docs read nvocc" on storage.objects;
create policy "portal docs read nvocc" on storage.objects for select to authenticated using (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'portal-docs' and (select public.is_staff()) and (select public.can_read_nvocc()));

-- a cancelled DO leaves the customer's portal at once, whoever cancels it
create or replace function public.tg_kl_do_void_portal() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  update public.kl_portal_docs set withdrawn_at = now(), withdrawn_by_name = coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = auth.uid()), 'DO cancelled')
   where booking_id = new.booking_id and tenant_id = new.tenant_id and slot = 'DO' and withdrawn_at is null;
  return null;
end $$;
drop trigger if exists kl_do_void_portal on public.kl_delivery_orders;
create trigger kl_do_void_portal after update of voided_at on public.kl_delivery_orders for each row when (old.voided_at is null and new.voided_at is not null) execute function public.tg_kl_do_void_portal();

-- a cancelled BL leaves it too, the copy and every draft, whoever cancels it and from wherever
create or replace function public.tg_kl_bl_cancelled_portal() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  update public.kl_portal_docs set withdrawn_at = now(), withdrawn_by_name = coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = auth.uid()), 'BL cancelled'),
         status = case when status = 'Waiting' then 'Withdrawn' else status end where bl_id = new.id and withdrawn_at is null;
  return null;
end $$;
drop trigger if exists kl_bl_cancelled_portal on public.bls;
create trigger kl_bl_cancelled_portal after update of status on public.bls for each row when (new.status = 'Cancelled' and old.status is distinct from 'Cancelled') execute function public.tg_kl_bl_cancelled_portal();
-- an amended BL: the copy sent before is not the BL any more. Staff send the re-issued one
create or replace function public.tg_kl_bl_amended_portal() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  update public.kl_portal_docs set withdrawn_at = now(), withdrawn_by_name = coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = auth.uid()), 'BL amended')
   where bl_id = new.bl_id and slot = 'HBL' and withdrawn_at is null;
  return null;
end $$;
drop trigger if exists kl_bl_amended_portal on public.bl_amendments;
create trigger kl_bl_amended_portal after insert or update of status on public.bl_amendments for each row when (new.status in ('Approved', 'Reissued')) execute function public.tg_kl_bl_amended_portal();

-- another booking party on a booking is another customer (3802 has the same for freight): what the first one was sent, wrote or approved is taken back, and staff send it again. Linking the first party changes nothing
create or replace function public.tg_kl_portal_party_changed() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_bl uuid;
begin
  if not public._kl_portal_on(new.tenant_id) then return null; end if;
  for v_bl in select distinct d.bl_id from public.kl_portal_docs d where d.booking_id = new.id and d.slot = 'HBL_DRAFT' and d.withdrawn_at is null loop
    perform public._kl_bl_mark(v_bl, 'Draft'); perform public._kl_bl_unapprove(v_bl, 'The booking party was changed.');
  end loop;
  update public.kl_portal_docs set withdrawn_at = now(), withdrawn_by_name = coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = auth.uid()), 'Booking party changed'),
         status = case when status = 'Waiting' then 'Withdrawn' else status end where booking_id = new.id and withdrawn_at is null;
  return null;
end $$;
drop trigger if exists zz_kl_portal_party_changed on public.bookings;
create trigger zz_kl_portal_party_changed after update of booking_party_id on public.bookings for each row
  when (nullif(btrim(old.booking_party_id::text), '') is not null and old.booking_party_id is distinct from new.booking_party_id) execute function public.tg_kl_portal_party_changed();

-- ---------- customer: the bodies of the 3810 helpers
create or replace function public._kl_portal_docs() returns table(id uuid, booking_ref text, slot text, version integer, file_name text, published_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  select d.id, b.booking_ref, d.slot, d.version, d.file_name, d.sent_at from public._kl_portal_mine() m join public.bookings b on b.id = m join public.kl_portal_docs d on d.booking_id = b.id
   where d.slot in ('HBL', 'CAN', 'DO') and d.withdrawn_at is null order by d.sent_at desc $$;
create or replace function public._kl_portal_doc_file(p_id uuid) returns table(tenant_id uuid, storage_path text, file_name text)
language sql stable security definer set search_path to 'public' as $$
  select d.tenant_id, d.storage_path, d.file_name from public.kl_portal_docs d where d.id = p_id and d.withdrawn_at is null and d.booking_id in (select public._kl_portal_mine()) $$;
create or replace function public._kl_portal_drafts()
returns table(id uuid, booking_ref text, pol text, pod text, version integer, file_name text, sent_at timestamptz, status text, decided_at timestamptz, decided_by_name text, correction text, can_open boolean, can_answer boolean, can_correct boolean)
language sql stable security definer set search_path to 'public' as $$
  select d.id, b.booking_ref, b.pol, b.pod, d.version, d.file_name, d.sent_at, d.status, d.decided_at, d.decided_by_name, d.correction, true, z.newest and d.status = 'Waiting', z.newest and d.status = 'Approved'
    from public._kl_portal_mine() m join public.bookings b on b.id = m join public.kl_portal_docs d on d.booking_id = b.id
   cross join lateral (select exists (select 1 from public.bls l where l.id = d.bl_id and l.status = 'Draft') and not exists (select 1 from public.kl_portal_docs x where x.bl_id = d.bl_id and x.slot = 'HBL_DRAFT' and x.withdrawn_at is null and x.version > d.version) newest) z
   where d.slot = 'HBL_DRAFT' and d.withdrawn_at is null order by d.sent_at desc $$;

create or replace function public._kl_portal_decide_draft(p_review uuid, p_approve boolean, p_correction text) returns boolean language plpgsql volatile security definer set search_path to 'public' as $$
declare d public.kl_portal_docs%rowtype; v_t uuid := public.auth_tenant_id(); v_name text; v_party text; v_note text := nullif(btrim(coalesce(p_correction, '')), ''); v_ref text; v_yes boolean := coalesce(p_approve, false); u uuid;
begin
  if public.rks_portal_party() is null or not public._kl_portal_on(v_t) then return false; end if;
  select x.booking_id into d.booking_id from public.kl_portal_docs x where x.id = p_review and x.tenant_id = v_t and x.slot = 'HBL_DRAFT';
  if not found then return false; end if;
  if d.booking_id not in (select public._kl_portal_mine()) then raise exception 'That draft was not found.' using errcode = 'no_data_found'; end if;
  select b.booking_ref into v_ref from public.bookings b where b.id = d.booking_id for update; -- in the same order as sending
  perform 1 from public.bls l where l.id = (select x.bl_id from public.kl_portal_docs x where x.id = p_review) for update; -- an Admin issuing it at this moment comes first, or waits for the answer
  select * into d from public.kl_portal_docs x where x.id = p_review for update;
  -- the BL this draft is of: another BL of the same booking may be out already
  if (select l.status from public.bls l where l.id = d.bl_id) in ('Issued', 'Released') then raise exception 'The BL is issued. Send us a message for a change.' using errcode = 'restrict_violation'; end if;
  if (select l.status from public.bls l where l.id = d.bl_id) is distinct from 'Draft' then raise exception 'This BL is cancelled.' using errcode = 'restrict_violation'; end if;
  if d.withdrawn_at is not null or exists (select 1 from public.kl_portal_docs x where x.bl_id = d.bl_id and x.slot = 'HBL_DRAFT' and x.withdrawn_at is null and x.version > d.version) then raise exception 'There is a newer draft. Open that one.' using errcode = 'restrict_violation'; end if;
  if not (d.status = 'Waiting' or (d.status = 'Approved' and not v_yes)) then raise exception 'This draft has already been answered.' using errcode = 'restrict_violation'; end if;
  if not v_yes and length(coalesce(v_note, '')) < 5 then raise exception 'Type what needs correcting.' using errcode = 'check_violation'; end if;
  if length(v_note) > 2000 then raise exception 'Keep the correction under 2000 characters.' using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(p.name), ''), p.email, 'Customer') into v_name from public.profiles p where p.id = auth.uid();
  select coalesce(p.display_name, p.legal_name) into v_party from public.parties p where p.id = public.rks_portal_party();
  update public.kl_portal_docs set status = case when v_yes then 'Approved' else 'Correction' end, decided_at = now(), decided_by = auth.uid(), decided_by_name = coalesce(v_name, 'Customer'), correction = case when not v_yes then v_note end, decided_via = 'Portal', recorded_by_name = null where id = d.id;
  if v_yes then perform public._kl_bl_mark(d.bl_id, 'Approved');
  else
    perform public._kl_bl_mark(d.bl_id, 'Draft');
    perform public._kl_bl_unapprove(d.bl_id, 'The customer asked for a correction.');
  end if;
  perform public._portal_note(v_t, public.rks_portal_party(), auth.uid(), case when v_yes then 'Approved BL draft' else 'Asked for a BL correction' end, v_ref || ' draft ' || d.version);
  for u in select a from public._portal_alert(v_t, 'rb.documents.approve_file.use') a union select d.sent_by where exists (select 1 from public.memberships m where m.user_id = d.sent_by and m.tenant_id = v_t) loop
    insert into public.notifications (tenant_id, user_id, type, title, body, link)
    values (v_t, u, 'hbl_draft_review', case when v_yes then 'BL draft approved by customer: ' else 'BL correction from customer: ' end || v_ref,
      coalesce(v_name, 'Customer') || coalesce(' (' || v_party || ')', '') || ' · version ' || d.version || case when v_yes then ' approved.' else ': ' || left(v_note, 300) end, '/nvocc/' || v_ref || '/bl/' || d.bl_id);
  end loop;
  return true;
end $$;

-- ---------- the House BL waits for the customer
select pg_temp.swap(3820, 'public.kl_bl_send_for_approval(uuid,text)', $a$  v_stamp := public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields);$a$, $b$  v := public._kl_bl_customer_ok(l.id); -- 3820
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  v_stamp := public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields);$b$);
select pg_temp.swap(3820, 'public.tg_kl_bl_sign_decided()', $a$  select name into v_name from public.profiles where id = auth.uid();$a$, $b$  if public._kl_bl_customer_ok(l.id) is not null then raise exception '%', public._kl_bl_customer_ok(l.id) using errcode = 'restrict_violation'; end if; -- 3820
  select name into v_name from public.profiles where id = auth.uid();$b$);
select pg_temp.swap(3820, 'public.tg_kl_bl_sign_guard()', $a$begin
  if not public._kl_bl_needs_sign(new.bl_type)$a$, $b$begin
  if new.role = 'House' and new.status in ('Issued', 'Released') and not (tg_op = 'UPDATE' and old.status in ('Issued', 'Released')) and public._kl_portal_on(new.tenant_id) then -- 3820: every House BL, whatever its type
    v := public._kl_bl_customer_text(new.id, new.booking_id, new.current_fields);
    if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  end if;
  if not public._kl_bl_needs_sign(new.bl_type)$b$);

-- BL approvals (3740): an approval that the customer's correction took back does not read as Approved any more
select pg_temp.swap(3820, 'public.kl_bl_approval_list()', $a$public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields) then 'Changed'$a$, $b$public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields)
          or a.status = 'Approved' and l.role = 'House' and public._kl_portal_on(l.tenant_id) and not exists (select 1 from public.kl_bl_signoffs s where s.bl_id = l.id and s.stamp = a.payload ->> 'stamp') /* 3820 */ then 'Changed'$b$);

-- and the list says when the customer's yes is still missing (src/lib/blApprovals.ts)
select pg_temp.swap(3820, 'public.kl_bl_approval_list()', $a$'for_me', me.adm and s.st = 'Waiting',$a$, $b$'for_me', me.adm and s.st = 'Waiting', 'customer', case when s.st = 'Waiting' then public._kl_bl_customer_ok(l.id) end, /* 3820 */$b$);
-- the booking page asks for the next step by the customer's real answer to each House BL, not by a step ticked by hand (src/lib/klGlance.ts): none, sent, changed, correction, ok
create or replace function public._kl_bl_draft_state(p_bl uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when public._kl_portal_on(l.tenant_id) then jsonb_build_object('is', case when d.id is null then 'none' when d.status = 'Correction' then 'correction' when d.text_stamp is distinct from public._kl_draft_text(l.booking_id, l.current_fields) then 'changed'
              when d.status = 'Approved' then 'ok' else 'sent' end, 'on', public.kl_local_date(d.sent_at)) end
    from public.bls l left join lateral (select x.* from public.kl_portal_docs x where x.bl_id = l.id and x.slot = 'HBL_DRAFT' and x.withdrawn_at is null order by x.version desc limit 1) d on true where l.id = p_bl $$;
select pg_temp.swap(3820, 'public.kl_booking_glance(uuid)', $a$'sign', public._kl_bl_needs_sign(l.bl_type),$a$, $b$'sign', public._kl_bl_needs_sign(l.bl_type), 'draft', public._kl_bl_draft_state(l.id), /* 3820 */$b$);

-- ---------- a file on the booking is not on the portal by itself any more. Agents: as before
select pg_temp.swap(3820, 'public.tg_portal_booking_document()', $a$  perform public.portal_notify_booking(new.tenant_id, b.party, $a$, $b$  perform public.portal_notify_booking(new.tenant_id, case when not public._kl_portal_on(new.tenant_id) then b.party end, $b$);
select pg_temp.swap(3820, 'public.portal_my_documents()', $a$   where public.portal_kind() is not null and d.removed_at is null$a$,
  $b$   where public.portal_kind() is not null and not (public.portal_kind() = 'customer' and public._kl_portal_on(public.auth_tenant_id())) /* 3820: they see what was sent */ and d.removed_at is null$b$);
select pg_temp.swap(3820, 'public.portal_booking_document_file(uuid)', $a$     and public.portal_kind() is not null
$a$, $b$     and public.portal_kind() is not null and not (public.portal_kind() = 'customer' and public._kl_portal_on(public.auth_tenant_id())) -- 3820
$b$);

revoke all on function public._kl_portal_on(uuid), public._kl_portal_mine(), public._kl_bl_issued(uuid), public._kl_draft_text(uuid, jsonb), public._kl_draft_stamp(uuid), public._kl_bl_customer_text(uuid, uuid, jsonb), public._kl_bl_customer_ok(uuid),
  public._kl_bl_mark(uuid, text), public._kl_bl_unapprove(uuid, text), public._kl_portal_docs(), public._kl_portal_doc_file(uuid), public._kl_portal_drafts(), public._kl_portal_decide_draft(uuid, boolean, text), public.tg_kl_do_void_portal(), public.tg_kl_bl_cancelled_portal(), public.tg_kl_bl_amended_portal(), public.tg_kl_portal_party_changed(), public._kl_bl_draft_state(uuid) from public, anon, authenticated;
do $g$ declare s text; begin
  foreach s in array array['kl_portal_doc_send(uuid,uuid,text,uuid,text,text)', 'kl_portal_doc_hide(uuid)', 'kl_portal_docs_staff(uuid)', 'kl_bl_draft_mail_tick(uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', s); execute format('grant execute on function public.%s to authenticated', s);
  end loop;
end $g$;
insert into public._functions_before (migration, signature, body) values (3820, '(done)', 'select 1');
notify pgrst, 'reload schema';
