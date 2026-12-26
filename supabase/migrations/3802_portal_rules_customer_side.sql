-- A second run stops here and changes nothing; 3802_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3802 and signature = '(done)') then raise exception '3802 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3802 (docs/RKS_PORTAL_RULES.md, Siddharth 26 Dec 2026): what an RKS customer sees and does. After 3800 and 3801. Kinetic is not changed, but for the calls about our own work that no portal login needs (at the end).
insert into public._functions_before (migration, signature, body)
select 3802, p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('rks_portal_shipments', 'rks_portal_shipment', 'rks_portal_document_file', 'rks_portal_detention', 'rks_portal_statement',
   'rks_portal_decide_hbl_draft', 'rks_portal_hbl_drafts', 'tg_ff_doc_portal_guard', 'tg_portal_ff_events', 'rks_portal_invoices', 'portal_invoice_file', 'portal_new_thread', 'notify_invoice_events', 'rks_payment_report_reject', 'account_statement',
   'tg_portal_hbl_draft_sent', 'portal_send_reminders', 'booking_close_blockers', 'unpaid_release_invoices', 'ff_missing_mandatory', 'rks_arrival_missing', 'ff_steps_for', 'party_gstin_gap', 'customer_overdue', 'rks_portal_documents', 'portal_my_invoices', 'rks_portal_report_payments') on conflict do nothing;

-- Rule 9: the list starts on the day the first real customer login is made; older shipments show while open. Any own booking still opens by its number.
alter table public.tenants add column if not exists portal_since date;
comment on column public.tenants.portal_since is 'The day the customer portal started here (first real customer login). Older closed shipments open by booking number only.';
create or replace function public.tg_portal_since() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.kind = 'customer' and not coalesce(new.is_test, false) then
    update public.tenants set portal_since = (new.created_at at time zone 'Asia/Kolkata')::date where id = new.tenant_id and portal_since is null;
  elsif tg_op = 'UPDATE' and new.kind = 'customer' and new.is_test and not coalesce(old.is_test, false) then -- a login marked as a test later does not count: take the first real one, or none yet
    update public.tenants t set portal_since = (select min((a.created_at at time zone 'Asia/Kolkata')::date) from public.portal_accounts a where a.tenant_id = t.id and a.kind = 'customer' and not coalesce(a.is_test, false))
     where t.id = new.tenant_id and t.portal_since = (new.created_at at time zone 'Asia/Kolkata')::date;
  end if;
  return null;
end $$;
drop trigger if exists portal_since on public.portal_accounts;
create trigger portal_since after insert or update of is_test on public.portal_accounts for each row execute function public.tg_portal_since();

-- Rule 12: staff already pick the hold reason from a fixed list; this is how the customer reads it. Anything typed by hand stays internal (null).
create or replace function public._portal_hold_line(p_reason text) returns text language sql immutable set search_path to 'public' as $$
  select case split_part(split_part(coalesce(p_reason, ''), ':', 1), ' (', 1)
    when 'Customer asked' then 'On hold as you asked' when 'Documents missing' then 'Documents are missing' when 'Payment pending' then 'Payment is pending'
    when 'Line or vessel issue' then 'Shipping line or vessel issue' when 'Customs issue' then 'Customs issue' when 'Cancelled by customer' then 'Cancelled at your request' end $$;

-- Rule 21: no statement of account on the portal, for any login role. This function is the one place that says it: both statement calls ask it, staff and agents never.
-- The ERP (3735) hides it at RKS too; its two conditions are replaced by this one. Should customers get it after all (owner, 26 Dec: hidden for now, decided later): let it answer false, and Admin and Accounts logins read it.
create or replace function public._portal_no_statement(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$ select public.is_rks_tenant(p_tenant) $$;

-- Rule 16: a correction can be asked until the HBL itself is there.
create or replace function public._portal_hbl_issued(p_ff uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.ff_shipments f where f.id = p_ff and coalesce(f.house_doc_version, 0) > 0)
      or exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'HBL' and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') $$;

create or replace function public._portal_do_sent(p_ff uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'DO' and d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') $$;

-- Rule 19: the Tax Invoice needs its own "Send to customer". Until then the customer keeps seeing the proforma they paid, without its PDF.
create table if not exists public.portal_proforma_kept (invoice_id uuid primary key, tenant_id uuid not null, proforma_no text, kept_at timestamptz not null default now());
alter table public.portal_proforma_kept enable row level security;
revoke all on public.portal_proforma_kept from public, anon, authenticated;
comment on table public.portal_proforma_kept is 'Proformas a customer already had when their Tax Invoice was made. Read only by the portal functions; the row goes once the Tax Invoice is sent.';
create or replace function public.tg_portal_tax_needs_send() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.type is distinct from 'AR' or not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if old.doc_kind = 'Proforma' and new.doc_kind = 'Tax Invoice' and coalesce(old.published_to_portal, false) then
    new.published_to_portal := false;
    insert into public.portal_proforma_kept (invoice_id, tenant_id, proforma_no) values (new.id, new.tenant_id, coalesce(new.proforma_no, old.invoice_no)) on conflict (invoice_id) do nothing;
  elsif new.published_to_portal and not coalesce(old.published_to_portal, false) then
    delete from public.portal_proforma_kept where invoice_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists zzz_portal_tax_needs_send on public.invoices;
create trigger zzz_portal_tax_needs_send before update of doc_kind, published_to_portal on public.invoices for each row execute function public.tg_portal_tax_needs_send();
create or replace function public._portal_proforma_kept(p_inv uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.portal_proforma_kept k where k.invoice_id = p_inv) $$;

-- Rule 18: why a DO cannot go to the customer yet, null when it can. An Admin's early release is the "DO released to CHA" tick with its reason (ff_do_payment_guard).
-- Only an Admin's tick counts: while nothing is owed the ERP lets others tick too, with any words. And it covers what was there when it was given, not an invoice made later.
create or replace function public._portal_do_released(p_ff uuid) returns timestamptz language sql stable security definer set search_path to 'public' as $$
  select max(t.ticked_at) from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id join public.ff_shipments f on f.id = t.ff_shipment_id
    join public.memberships m on m.user_id = t.ticked_by and m.tenant_id = f.tenant_id and m.role = 'admin'
   where t.ff_shipment_id = p_ff and l.code = 'imp_do_release_cha' and t.unticked_at is null and not coalesce(t.skipped, false) and t.note ilike 'Released without full payment:%' $$;
create or replace function public._portal_do_wait(p_ff uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select nullif(concat_ws(' ', case when r.at is null then nullif(public._rks_do_block_reason(p_ff), '') end,
      (select 'Payment is still pending on debit note ' || string_agg(i.invoice_no, ', ' order by i.invoice_no) || '.' from public.invoices i
        where r.at is null and i.ff_shipment_id = p_ff and i.type = 'AR' and i.doc_kind = 'Debit Note' and i.deleted_at is null and i.paid_at is null and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void') and public._invoice_balance(i.id) > 0.005),
      (select 'Payment is pending on ' || string_agg(coalesce(i.erp_ref, i.invoice_no, 'an invoice'), ', ' order by i.created_at) || ', made after an Admin released the DO.' from public.invoices i
        where i.created_at > r.at and i.ff_shipment_id = p_ff and i.type = 'AR' and i.doc_kind in ('Proforma', 'Tax Invoice', 'Debit Note') and i.deleted_at is null and i.paid_at is null
          and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void', 'Paid') and public._invoice_balance(i.id) > 0.005)), '') from (select public._portal_do_released(p_ff) at) r $$;

-- The draft that decides: the newest file of this use of the booking. Removed and superseded ones do not count, but one with a correction does until a newer draft is there. Files of an earlier use (Reuse, 0811) never count.
create or replace function public._portal_newest_draft(p_ff uuid) returns table(doc_id uuid, version int, status text) language sql stable security definer set search_path to 'public' as $$
  select d.id, d.version, r.status from public.ff_doc_files d
    left join lateral (select x.status from public.ff_hbl_draft_reviews x where x.doc_file_id = d.id and x.status <> 'Withdrawn' and x.withdrawn_at is null order by x.sent_at desc limit 1) r on true
   where d.ff_shipment_id = p_ff and d.slot = 'HBL_DRAFT' and d.prev_use_id is null and (r.status is not distinct from 'Correction' or d.deleted_at is null and coalesce(d.status, '') <> 'Superseded')
   order by d.version desc, d.uploaded_at desc limit 1 $$;
-- Rules 16 and 30: no HBL goes to the customer before its newest draft was approved, on the portal or by the mail tick. Null when it may go.
create or replace function public._portal_hbl_wait(p_ff uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select case when x.doc_id is null then 'Send the HBL draft first. The HBL goes to the customer after they approve the draft, on the portal or on mail.'
              when x.status = 'Approved' then null
              when x.status = 'Waiting' then 'The customer has not approved the HBL draft yet. If they did on mail, tick "Customer confirmed on mail" first.'
              when x.status = 'Correction' then 'The customer asked for a correction. Send the corrected draft first; the HBL goes after they approve it.'
              else 'The newest HBL draft (version ' || x.version || ') has not gone to the customer yet. Send it, or tick "Customer confirmed on mail". The HBL goes after they approve it.' end
    from (select 1) one left join lateral public._portal_newest_draft(p_ff) x on true $$;
-- Until when the customer answers a draft: until the HBL is there and its draft is approved. An HBL that staff uploaded early does not go out without that answer, so the draft stays open.
create or replace function public._portal_draft_locked(p_ff uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public._portal_hbl_issued(p_ff) and (public._portal_hbl_wait(p_ff) is null
      or exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'HBL' and d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded')) $$;

-- Rule 19, the invoice as a file on the Documents tab: only once every invoice of that kind on the booking is approved, and there is one. Null when it can go. Asked again each time the customer opens it.
create or replace function public._portal_paper_wait(p_ff uuid, p_slot text) returns text language sql stable security definer set search_path to 'public' as $$
  select case when p_slot is null or p_slot not in ('CUST_FREIGHT_INV', 'CUST_LOCAL_INV') then null
              when x.waits then 'The ' || k.kind || ' invoice on this booking is not approved yet. It goes to the customer after that.'
              when not x.ready then 'There is no approved ' || k.kind || ' invoice on this booking, so its file does not go to the customer.' end
    from (select case p_slot when 'CUST_LOCAL_INV' then 'local' else 'freight' end kind) k
   cross join lateral (select coalesce(bool_or(public._portal_invoice_unapproved(i.id)), false) waits, coalesce(bool_or(i.doc_kind = 'Proforma' or coalesce(i.status, '') <> 'Draft'), false) ready from public.invoices i
      where p_slot in ('CUST_FREIGHT_INV', 'CUST_LOCAL_INV') and i.ff_shipment_id = p_ff and i.type = 'AR' and i.doc_kind in ('Proforma', 'Tax Invoice') and i.deleted_at is null and i.cancelled_at is null
        and coalesce(i.status, '') not in ('Cancelled', 'Void')
        and (k.kind = any (public._rks_invoice_kinds(i.id)) or k.kind = 'local' and public._rks_invoice_kinds(i.id) && array['detention', 'repair'])) x $$; -- those two have no slot of their own: they count as local
create or replace function public._portal_paper_ok(p_tenant uuid, p_ff uuid, p_slot text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select not public.is_rks_tenant(p_tenant) or public._portal_paper_wait(p_ff, p_slot) is null $$;

-- Where the shipment is, in the five words the portal pages show (src/lib/portalStatus.ts). Our own step names stay with us.
create or replace function public._portal_stage(p_stage text) returns text language sql immutable set search_path to 'public' as $$
  select case when p_stage ~* 'deliver' then 'Delivered' when p_stage ~* '(arriv|discharg|\mpod\M)' then 'Arrived' when p_stage ~* '(sail|on board|transit|depart|flown|on water)' then 'Sailed'
              when p_stage ~* '(gate|cfs|received|stuff|handed over)' then 'Gated in' when p_stage is not null then 'Booked' end $$;

-- An HBL or DO shown with the old button before these rules never met the payment and approval checks. Those that do not pass now are taken back, and staff send them again; the undo puts them back.
-- 3802 does it for RKS, 3830 for Kinetic freight. A file sent again leaves the list.
create table if not exists public.portal_docs_taken_back (doc_file_id uuid primary key, migration int not null, slot text not null, party_id uuid, at timestamptz not null default now());
alter table public.portal_docs_taken_back enable row level security;
revoke all on public.portal_docs_taken_back from public, anon, authenticated;
comment on table public.portal_docs_taken_back is 'HBL and DO files that were visible to customers before the portal rules and did not pass them. Taken back by 3802 (RKS) and 3830 (Kinetic); their undo files put them back.';
create or replace function public._portal_take_back_old(p_mig int, p_tenant uuid) returns int language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  with old as (
    insert into public.portal_docs_taken_back (doc_file_id, migration, slot, party_id)
    select d.id, p_mig, d.slot, coalesce(f.booking_party_id, public.try_uuid(f.customer_id::text)) from public.ff_doc_files d join public.ff_shipments f on f.id = d.ff_shipment_id
     where d.tenant_id = p_tenant and d.visible_to_portal and d.slot in ('HBL', 'DO') and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded' and (case d.slot when 'DO' then public._portal_do_wait(d.ff_shipment_id) else public._portal_hbl_wait(d.ff_shipment_id) end) is not null
       -- an HBL that customers had before rule 30 and that never had a draft stays with them
       and (d.slot = 'DO' or exists (select 1 from public.ff_hbl_draft_reviews r join public.ff_doc_files x on x.id = r.doc_file_id where r.ff_shipment_id = d.ff_shipment_id and r.status <> 'Withdrawn' and x.prev_use_id is null and (r.status in ('Correction', 'Approved') or x.deleted_at is null)))
    on conflict (doc_file_id) do nothing returning doc_file_id)
  update public.ff_doc_files d set visible_to_portal = false from old where d.id = old.doc_file_id;
  get diagnostics n = row_count;
  return n;
end $$;
-- for the undo files, once the checks are off again: only a file that is still there, under the same document, for the same customer
create or replace function public._portal_put_back_old(p_mig int) returns int language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  update public.ff_doc_files d set visible_to_portal = true from public.portal_docs_taken_back b, public.ff_shipments f
   where b.migration = p_mig and d.id = b.doc_file_id and f.id = d.ff_shipment_id and not d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded' and d.slot = b.slot
     and coalesce(f.booking_party_id, public.try_uuid(f.customer_id::text)) is not distinct from b.party_id
     and not exists (select 1 from public.ff_doc_files n where n.ff_shipment_id = d.ff_shipment_id and n.slot = d.slot and n.version > d.version and n.visible_to_portal and n.deleted_at is null and coalesce(n.status, '') <> 'Superseded'); -- a newer one was sent since
  get diagnostics n = row_count;
  delete from public.portal_docs_taken_back where migration = p_mig;
  return n;
end $$;

-- Rule 8: another booking party on a booking is another customer. What the first one was sent, wrote or approved is taken back: staff send it again to the new one.
create or replace function public.tg_portal_party_changed() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_me text := coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = auth.uid()), 'Staff'); v_was text := coalesce(current_setting('app.booking_close', true), '');
begin
  if not public.is_rks_tenant(new.tenant_id) then return null; end if;
  perform set_config('app.booking_close', '1', true);
  if not public._portal_hbl_issued(new.id) then
    update public.ff_doc_files d set approved_at = null, approved_by_name = null where d.ff_shipment_id = new.id and d.approved_at is not null
       and exists (select 1 from public.ff_hbl_draft_reviews r where r.doc_file_id = d.id and r.status <> 'Withdrawn'); -- our own yes went on top of theirs
  end if;
  update public.ff_hbl_draft_reviews set status = 'Withdrawn', withdrawn_at = now(), withdrawn_by_name = v_me where ff_shipment_id = new.id and status <> 'Withdrawn';
  update public.ff_doc_files set visible_to_portal = false where ff_shipment_id = new.id and visible_to_portal;
  perform set_config('app.booking_close', v_was, true);
  return null;
end $$;
drop trigger if exists zz_portal_party_changed on public.ff_shipments;
create trigger zz_portal_party_changed after update on public.ff_shipments for each row
  when (coalesce(old.booking_party_id::text, old.customer_id::text) is not null and coalesce(old.booking_party_id::text, old.customer_id::text) is distinct from coalesce(new.booking_party_id::text, new.customer_id::text)) execute function public.tg_portal_party_changed();

-- Rule 17: the customer hears about an HBL, arrival notice or DO when staff send it, not before.
create or replace function public.tg_portal_doc_sent() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare s record; v text;
begin
  if new.visible_to_portal then delete from public.portal_docs_taken_back where doc_file_id = new.id; end if; -- sent again
  if not new.visible_to_portal or (tg_op = 'UPDATE' and old.visible_to_portal) or new.slot not in ('HBL', 'CAN', 'DO') or new.deleted_at is not null or not public.is_rks_tenant(new.tenant_id) then return null; end if;
  select f.ref, f.is_test, coalesce(f.booking_party_id, public.try_uuid(f.customer_id::text)) party into s from public.ff_shipments f where f.id = new.ff_shipment_id;
  if s.party is null or coalesce(s.is_test, false) then return null; end if;
  v := case new.slot when 'HBL' then 'HBL' when 'CAN' then 'Arrival notice' else 'Delivery order' end;
  perform public.portal_notify_party(new.tenant_id, s.party, 'customer', case new.slot when 'HBL' then 'hbl_issued' when 'CAN' then 'arrival_notice' else 'do_ready' end,
    v || ' for ' || coalesce(s.ref, 'your shipment'), 'The ' || case new.slot when 'HBL' then 'HBL' else lower(v) end || ' for ' || coalesce(s.ref, 'your shipment') || ' is on your portal.', '/documents');
  return null;
end $$;
drop trigger if exists zz_portal_doc_sent on public.ff_doc_files;
create trigger zz_portal_doc_sent after insert or update of visible_to_portal on public.ff_doc_files for each row execute function public.tg_portal_doc_sent();

-- a draft the customer can still open: not taken back, replaced or removed, and not of an earlier use of a booking number that was given to somebody else
create or replace function public._portal_draft_open(p_doc uuid, p_withdrawn timestamptz) returns boolean language sql stable security definer set search_path to 'public' as $$
  select p_withdrawn is null and exists (select 1 from public.ff_doc_files d where d.id = p_doc and d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') $$;
drop function if exists public.rks_portal_hbl_drafts();
create function public.rks_portal_hbl_drafts()
returns table(id uuid, booking_ref text, pol text, pod text, version integer, file_name text, sent_at timestamptz, status text, decided_at timestamptz, decided_by_name text,
              correction text, can_open boolean, can_answer boolean, can_correct boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_role text; v_any boolean := public.is_rks_tenant(public.auth_tenant_id()); -- rule 15: any login of an RKS customer
begin
  if coalesce(public.portal_kind(), '') <> 'customer' then return; end if;
  select pa.portal_role into v_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id();
  v_any := v_any or coalesce(v_role, 'Admin') in ('Admin', 'Operations', 'Booker');
  return query
  select r.id, f.ref, f.port_of_loading, f.destination, r.version, d.file_name, r.sent_at, r.status, r.decided_at, r.decided_by_name, r.correction,
         o.ok, r.status = 'Waiting' and v_any and o.ok and not (public.is_rks_tenant(r.tenant_id) and public._portal_draft_locked(r.ff_shipment_id)),
         r.status = 'Approved' and v_any and o.ok and public.is_rks_tenant(r.tenant_id) and not public._portal_draft_locked(r.ff_shipment_id)
    from public.ff_hbl_draft_reviews r
    join public.ff_shipments f on f.id = r.ff_shipment_id
    join public.ff_doc_files d on d.id = r.doc_file_id
   cross join lateral (select public._portal_draft_open(d.id, r.withdrawn_at) ok) o
   where r.tenant_id = public.auth_tenant_id() and r.status <> 'Withdrawn' and r.withdrawn_at is null and d.deleted_at is null and public.rks_portal_owns_ff(r.ff_shipment_id)
   order by r.sent_at desc;
end $$;
revoke all on function public.rks_portal_hbl_drafts() from public, anon;
grant execute on function public.rks_portal_hbl_drafts() to authenticated;

create or replace function public.rks_portal_document_file(p_file uuid) returns table(tenant_id uuid, storage_path text, file_name text)
language sql stable security definer set search_path to 'public' as $$
  -- 3802: also for an older closed shipment opened by its number
  select d.tenant_id, d.storage_path, d.file_name from public.ff_doc_files d join public.ff_shipments s on s.id = d.ff_shipment_id
   where d.id = p_file and public.rks_portal_party() is not null and d.tenant_id = public.auth_tenant_id() and public.rks_portal_owns_ff(d.ff_shipment_id) and not s.is_consol_parent
     and (not coalesce(s.is_test, false) or public.rks_portal_is_test_login())
     and d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded' and public._portal_paper_ok(d.tenant_id, d.ff_shipment_id, d.slot) and public._rks_portal_slot_mine(d.slot) $$;

-- Changes inside existing functions; each stops the whole update if its line is not there exactly once.
do $x$
declare c record; d text; n int; chk text := current_setting('check_function_bodies');
begin
  perform set_config('check_function_bodies', 'off', true); -- some functions change in several steps and are only whole after the last one
  for c in select * from (values
    ('rks_portal_shipments', $a$     and not f.is_consol_parent$a$, $b$     and not f.is_consol_parent
     and (not public.is_rks_tenant(f.tenant_id) or (coalesce(f.hold_reason, '') not like 'Number free to reuse%' -- 3802
          and (not (coalesce(f.lc_closed, false) or f.closed_at is not null) or (f.created_at at time zone 'Asia/Kolkata')::date >= (select t.portal_since from public.tenants t where t.id = f.tenant_id))))$b$),
    ('rks_portal_shipments', $a$f.workflow_status, f.lc_stage,$a$, $b$f.workflow_status, case when public.is_rks_tenant(f.tenant_id) then public._portal_stage(f.lc_stage) else f.lc_stage end,$b$),
    ('rks_portal_shipment', $a$'lc_stage', f.lc_stage,$a$, $b$'lc_stage', case when public.is_rks_tenant(f.tenant_id) then public._portal_stage(f.lc_stage) else f.lc_stage end,$b$),
    -- rule 19: the invoice as a file
    ('rks_portal_shipment', $a$public._rks_portal_slot_mine(d.slot)$a$, $b$public._portal_paper_ok(d.tenant_id, d.ff_shipment_id, d.slot) and public._rks_portal_slot_mine(d.slot)$b$),
    ('rks_portal_documents', $a$public._rks_portal_slot_mine(d.slot)$a$, $b$public._portal_paper_ok(d.tenant_id, d.ff_shipment_id, d.slot) /* 3802 */ and public._rks_portal_slot_mine(d.slot)$b$),
    ('rks_portal_shipment', $a$'on_hold', f.on_hold,$a$, $b$'on_hold', f.on_hold, 'hold_line', case when f.on_hold and public.is_rks_tenant(f.tenant_id) then public._portal_hold_line(f.hold_reason) end, -- 3802
   $b$),
    ('rks_portal_shipment', $a$r.ff_shipment_id = f.id and r.status = 'Waiting')$a$, $b$r.ff_shipment_id = f.id and r.status = 'Waiting' and public._portal_draft_open(r.doc_file_id, r.withdrawn_at)) and not (public.is_rks_tenant(f.tenant_id) and public._portal_draft_locked(f.id))$b$),
    ('rks_portal_shipment', $a$'lc_closed', f.lc_closed,$a$, $b$'lc_closed', coalesce(f.lc_closed, false) or (public.is_rks_tenant(f.tenant_id) and f.closed_at is not null),$b$),
    ('rks_portal_shipment', $a$'do_issued', f.do_issued,$a$, $b$'do_issued', case when public.is_rks_tenant(f.tenant_id) then public._portal_do_sent(f.id) else f.do_issued end,$b$),
    -- a payment confirmed, or not found, on a proforma whose Tax Invoice is not sent yet
    ('notify_invoice_events', $a$old.paid_at is null and new.published_to_portal then$a$, $b$old.paid_at is null and (new.published_to_portal or public._portal_proforma_kept(new.id)) then /* 3802 */$b$),
    ('notify_invoice_events', $a$'Payment received for invoice ' || coalesce(new.zoho_invoice_id, new.invoice_no)$a$, $b$'Payment received for invoice ' || case when new.published_to_portal then coalesce(new.zoho_invoice_id, new.invoice_no) else coalesce(new.proforma_no, new.invoice_no) end$b$),
    ('notify_invoice_events', $a$your payment for invoice ' || coalesce(new.zoho_invoice_id, new.invoice_no)$a$, $b$your payment for invoice ' || case when new.published_to_portal then coalesce(new.zoho_invoice_id, new.invoice_no) else coalesce(new.proforma_no, new.invoice_no) end$b$),
    -- only the logins that see invoices hear about them
    ('notify_invoice_events', $a$pa.tenant_id = new.tenant_id$a$, $b$pa.tenant_id = new.tenant_id and (not public.is_rks_tenant(new.tenant_id) or coalesce(pa.portal_role, 'Admin') in ('Admin', 'Accounts'))$b$),
    ('rks_payment_report_reject', $a$i.party_id is not null and i.published_to_portal then$a$, $b$i.party_id is not null and (i.published_to_portal or public._portal_proforma_kept(i.id)) then$b$),
    ('rks_payment_report_reject', $a$payment for ' || coalesce(i.zoho_invoice_number, i.invoice_no)$a$, $b$payment for ' || case when i.published_to_portal then coalesce(i.zoho_invoice_number, i.invoice_no) else coalesce(i.proforma_no, i.invoice_no) end$b$),
    -- rule 21, the older statement call too
    ('account_statement', $a$or not public._kl_portal_money() or public.is_rks_tenant(public.auth_tenant_id()) then return;$a$, $b$or not public._kl_portal_money() or public._portal_no_statement(public.auth_tenant_id()) or (public.is_rks_tenant(public.auth_tenant_id()) and not public.portal_role_can('accounts')) /* 3802 */ then return;$b$),
    -- rule 10: free days yes, the detention amount no
    ('rks_portal_detention', $a$case when public.portal_role_can('accounts') then d.expected end$a$, $b$case when public.portal_role_can('accounts') and not public.is_rks_tenant(s.tenant_id) then d.expected end$b$),
    -- rule 21: the statement is asked for, not downloaded
    ('rks_portal_statement', $a$  if v_party is null or not public.portal_role_can('accounts') or public.is_rks_tenant(v_t) then return null; end if;$a$, $b$  if v_party is null or not public.portal_role_can('accounts') or public._portal_no_statement(v_t) then return null; end if; /* 3802 */$b$),
    ('rks_portal_decide_hbl_draft', $a$  if coalesce(v_role, 'Admin') not in ('Admin', 'Operations', 'Booker') then$a$, $b$  if coalesce(v_role, 'Admin') not in ('Admin', 'Operations', 'Booker') and not public.is_rks_tenant(public.auth_tenant_id()) then$b$),
    ('rks_portal_decide_hbl_draft', $a$  if r.status <> 'Waiting' then$a$, $b$  if public.is_rks_tenant(r.tenant_id) and (r.status = 'Waiting' or r.status = 'Approved' and not p_approve) and public._portal_draft_locked(r.ff_shipment_id) then -- 3802
    raise exception 'The HBL is already issued. Send us a message instead.' using errcode = 'restrict_violation'; end if;
  if r.status = 'Approved' and not p_approve and public.is_rks_tenant(r.tenant_id) then null; -- a correction after approving
  elsif r.status <> 'Waiting' then$b$),
    ('rks_portal_decide_hbl_draft', $a$correction = case when p_approve then null else v_note end$a$, $b$correction = case when p_approve then null else v_note end, decided_via = 'Portal', recorded_by_name = null$b$),
    -- rule 18: a DO goes to the customer once released: everything paid, or an Admin released it with a reason
    ('tg_ff_doc_portal_guard', $a$  return new;$a$, $b$  if new.visible_to_portal and new.slot = 'DO' and (tg_op = 'INSERT' or not coalesce(old.visible_to_portal, false) or old.slot is distinct from new.slot) and public.is_rks_tenant(new.tenant_id)
     and public._portal_do_wait(new.ff_shipment_id) is not null then -- 3802
    raise exception '% The DO goes to the customer after payment, or once an Admin releases it with a reason.', public._portal_do_wait(new.ff_shipment_id) using errcode = 'restrict_violation';
  end if;
  if new.visible_to_portal and new.slot = 'HBL' and (tg_op = 'INSERT' or not coalesce(old.visible_to_portal, false) or old.slot is distinct from new.slot) and public.is_rks_tenant(new.tenant_id) and public._portal_hbl_wait(new.ff_shipment_id) is not null then
    raise exception '%', public._portal_hbl_wait(new.ff_shipment_id) using errcode = 'restrict_violation'; end if;
  if new.visible_to_portal and not public._portal_paper_ok(new.tenant_id, new.ff_shipment_id, new.slot) then raise exception '%', public._portal_paper_wait(new.ff_shipment_id, new.slot) using errcode = 'restrict_violation'; end if; -- rule 19
  return new;$b$),
    -- the drafts page has the buttons, the documents page has not
    ('tg_portal_hbl_draft_sent', $a$    '/documents');$a$, $b$    '/hbl-drafts');$b$),
    -- rule 19: no reminder for a proforma that the customer does not see, and none to a login that sees no invoices
    ('portal_send_reminders', $a$              and x.due_date <= v_today + 3 loop$a$, $b$              and x.due_date <= v_today + 3 and not public._portal_invoice_unapproved(x.id) loop /* 3802 */$b$),
    ('portal_send_reminders', $a$and pa.party_id = i.party_id loop$a$, $b$and pa.party_id = i.party_id and (not public.is_rks_tenant(i.tenant_id) or coalesce(pa.portal_role, 'Admin') in ('Admin', 'Accounts')) loop$b$),
    ('tg_portal_ff_events', $a$  if coalesce(new.house_doc_version, 0) > coalesce(old.house_doc_version, 0) and$a$, $b$  if not public.is_rks_tenant(new.tenant_id) and coalesce(new.house_doc_version, 0) > coalesce(old.house_doc_version, 0) and$b$),
    ('tg_portal_ff_events', $a$  if coalesce(new.arrival_notice_sent, false) and$a$, $b$  if not public.is_rks_tenant(new.tenant_id) and coalesce(new.arrival_notice_sent, false) and$b$),
    ('tg_portal_ff_events', $a$  if coalesce(new.do_issued, false) and$a$, $b$  if not public.is_rks_tenant(new.tenant_id) and coalesce(new.do_issued, false) and$b$),
    ('rks_portal_invoices', $a$  select i.id, coalesce(i.zoho_invoice_number, i.invoice_no), i.doc_kind, s.ref,$a$, $b$  select i.id, case when k.kept then coalesce(i.proforma_no, i.invoice_no) else coalesce(i.zoho_invoice_number, i.invoice_no) end, case when k.kept then 'Proforma' else i.doc_kind end, s.ref, -- 3802
        $b$),
    ('rks_portal_invoices', $a$public._portal_pdf_current(i.id, i.pdf_path) is not null$a$, $b$not k.kept and public._portal_pdf_current(i.id, i.pdf_path) is not null$b$),
    ('rks_portal_invoices', $a$    left join public.ff_shipments s on s.id = i.ff_shipment_id$a$, $b$    left join public.ff_shipments s on s.id = i.ff_shipment_id
   cross join lateral (select not i.published_to_portal and public._portal_proforma_kept(i.id) kept) k$b$),
    ('rks_portal_invoices', $a$     and i.published_to_portal$a$, $b$     and (i.published_to_portal or k.kept)$b$),
    ('portal_invoice_file', $a$public._portal_pdf_current(i.id, i.pdf_path), i.receipt_path, i.receipt_name,$a$, $b$case when i.published_to_portal then public._portal_pdf_current(i.id, i.pdf_path) end, case when i.published_to_portal then i.receipt_path end, case when i.published_to_portal then i.receipt_name end,$b$),
    ('portal_invoice_file', $a$coalesce(i.zoho_invoice_id, i.invoice_no),$a$, $b$case when i.published_to_portal then coalesce(i.zoho_invoice_id, i.invoice_no) else coalesce(i.proforma_no, i.invoice_no) end,$b$),
    -- the older list too: a Tax Invoice that is not sent yet is still the proforma they know, and a receipt names the Tax Invoice
    ('portal_my_invoices', $a$coalesce(i.zoho_invoice_number, i.invoice_no),$a$, $b$case when i.published_to_portal then coalesce(i.zoho_invoice_number, i.invoice_no) else coalesce(i.proforma_no, i.invoice_no) end,$b$),
    ('portal_my_invoices', $a$i.status, i.doc_kind,$a$, $b$i.status, case when i.published_to_portal or not public._portal_proforma_kept(i.id) then i.doc_kind else 'Proforma' end,$b$),
    ('portal_my_invoices', $a$i.pdf_path is not null,$a$, $b$coalesce(i.published_to_portal, false) and public._portal_pdf_current(i.id, i.pdf_path) is not null,$b$),
    ('portal_my_invoices', $a$i.receipt_path is not null$a$, $b$coalesce(i.published_to_portal, false) and i.receipt_path is not null /* 3802 */$b$),
    ('portal_new_thread', $a$      select x.id into v_ship from public.rks_portal_shipments() x where x.ref = btrim(p_ref);$a$, $b$      v_ship := public.try_uuid(public.rks_portal_shipment(btrim(p_ref)) ->> 'id'); /* 3802: older closed ones too */$b$)
  ) v(fn, a, b) loop
    select count(*), max(pg_get_functiondef(p.oid)) into n, d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = c.fn;
    if n <> 1 or length(d) - length(replace(d, c.a, '')) <> length(c.a) then raise exception '3802: % is not as expected (%)', c.fn, left(c.a, 60); end if;
    execute replace(d, c.a, c.b);
  end loop;
  perform set_config('check_function_bodies', 'on', true);
  execute pg_get_functiondef('public.rks_portal_invoices()'::regprocedure); -- the finished one must be valid
  perform set_config('check_function_bodies', chk, true);
end $x$;

-- the refusals of a payment report name the invoice as the customer knows it
do $x$ declare d text := pg_get_functiondef('public.rks_portal_report_payments(jsonb,date,text,text)'::regprocedure); a constant text := 'coalesce(i.zoho_invoice_number, i.invoice_no)'; begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 4 then raise exception '3802: rks_portal_report_payments is not as expected'; end if;
  execute replace(d, a, 'case when i.published_to_portal then coalesce(i.zoho_invoice_number, i.invoice_no) else coalesce(i.proforma_no, i.invoice_no) end');
end $x$;

-- Rules 12 and 19: why a document waits. Our own words name invoices, also proformas nobody approved, and any login could ask about any booking. A portal login hears only that it waits; staff get the same answer as before.
do $x$ declare d text := pg_get_functiondef('public.release_blocked_reason(uuid,uuid)'::regprocedure); begin
  if (length(d) - length(replace(d, 'public.release_blocked_reason(', ''))) / length('public.release_blocked_reason(') <> 1 then raise exception '3802: release_blocked_reason is not as expected'; end if;
  insert into public._functions_before (migration, signature, body) values (3802, 'public.release_blocked_reason(uuid,uuid)', d);
  execute replace(d, 'public.release_blocked_reason(', 'public._release_blocked_full(');
end $x$;
create or replace function public.release_blocked_reason(p_booking uuid, p_ff uuid) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare v text := public._release_blocked_full(p_booking, p_ff);
begin
  if public._portal_fenced() and public.is_rks_tenant(public.auth_tenant_id()) then
    -- no answer about a booking that is not theirs; the same words as when it waits, because nothing here may read as "released"
    if v is not null or not (coalesce(public.portal_can_see_booking(p_booking), false) or coalesce(public.rks_portal_owns_ff(p_ff), false)) then return 'This is not released yet. Please send us a message.'; end if;
  end if;
  return v;
end $$;
revoke all on function public._release_blocked_full(uuid, uuid) from public, anon, authenticated;

-- Calls about our own work that every login could make: they gave draft and unapproved invoice numbers and our steps and papers, also to a login that may not see invoices, for any booking id.
-- No page of the portal uses them. At every company a portal login gets nothing; "what stops the closing" says that something does, never that nothing does. Staff: as before.
do $x$
declare c record; d text;
begin
  d := pg_get_functiondef('public.unpaid_release_invoices(uuid,uuid)'::regprocedure); -- "why a document waits" still has to count them for a portal login
  execute replace(d, 'public.unpaid_release_invoices(', 'public._unpaid_release_full(');
  for c in select * from (values
    ('_release_blocked_full', 'public.unpaid_release_invoices(', 'public._unpaid_release_full(', 2),
    ('unpaid_release_invoices', $a$   where not public._portal_not_mine(p_booking, p_ff) and i.tenant_id = public.auth_tenant_id()$a$, $b$   where not (select public._portal_fenced()) /* 3802 */ and i.tenant_id = public.auth_tenant_id()$b$, 1),
    ('booking_close_blockers', E'begin\n', E'begin\n  if public._portal_fenced() then return array[''please ask us'']; end if; -- 3802\n', 1),
    ('ff_missing_mandatory', E'begin\n', E'begin\n  if public._portal_fenced() then return out; end if; -- 3802\n', 1),
    ('party_gstin_gap', E'begin\n', E'begin\n  if public._portal_fenced() then return null; end if; -- 3802\n', 1),
    ('rks_arrival_missing', $a$or exists (select 1 from public.ff_shipments s where$a$, $b$or not public._portal_fenced() /* 3802 */ and exists (select 1 from public.ff_shipments s where$b$, 1),
    ('ff_steps_for', $a$   where exists (select 1 from public.ff_shipments s where$a$, $b$   where not (select public._portal_fenced()) /* 3802 */ and exists (select 1 from public.ff_shipments s where$b$, 1),
    ('customer_overdue', $a$  select case when not public._may_see_overdue()$a$, $b$  select case when public._portal_fenced() then null /* 3802 */ when not public._may_see_overdue()$b$, 1)) v(fn, a, b, n) loop
    select pg_get_functiondef(p.oid) into strict d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = c.fn;
    if (length(d) - length(replace(d, c.a, ''))) / length(c.a) <> c.n then raise exception '3802: % is not as expected', c.fn; end if;
    execute replace(d, c.a, c.b);
  end loop;
end $x$;
revoke all on function public._unpaid_release_full(uuid, uuid) from public, anon, authenticated;

-- The list also gives the hold reason in our words, and "DO ready" only once the DO was sent. One more column, so the function is made again.
do $x$
declare d text; v text; c record;
begin
  select pg_get_functiondef('public.rks_portal_shipments()'::regprocedure) into d; v := d;
  for c in select * from (values ('hbl_draft_waiting boolean)', 'hbl_draft_waiting boolean, hold_line text)'),
    ('f.lc_closed, f.on_hold, f.do_issued,', 'coalesce(f.lc_closed, false) or (public.is_rks_tenant(f.tenant_id) and f.closed_at is not null), f.on_hold, case when public.is_rks_tenant(f.tenant_id) then public._portal_do_sent(f.id) else f.do_issued end,'),
    ('r.ff_shipment_id = f.id and r.status = ''Waiting'')', 'r.ff_shipment_id = f.id and r.status = ''Waiting'' and public._portal_draft_open(r.doc_file_id, r.withdrawn_at)) and not (public.is_rks_tenant(f.tenant_id) and public._portal_draft_locked(f.id)),
         case when f.on_hold and public.is_rks_tenant(f.tenant_id) then public._portal_hold_line(f.hold_reason) end')) x(a, b) loop
    if length(v) - length(replace(v, c.a, '')) <> length(c.a) then raise exception '3802: rks_portal_shipments is not as expected (%)', c.a; end if;
    v := replace(v, c.a, c.b);
  end loop;
  drop function public.rks_portal_shipments(); execute v;
end $x$;
revoke all on function public.rks_portal_shipments() from public, anon;
grant execute on function public.rks_portal_shipments() to authenticated, service_role;
revoke all on function public._portal_hold_line(text), public._portal_no_statement(uuid), public._portal_draft_open(uuid, timestamptz), public._portal_hbl_issued(uuid), public._portal_proforma_kept(uuid), public._portal_do_wait(uuid), public._portal_do_released(uuid), public._portal_newest_draft(uuid), public._portal_hbl_wait(uuid), public._portal_draft_locked(uuid), public.tg_portal_party_changed(), public._portal_do_sent(uuid), public.tg_portal_since(), public.tg_portal_tax_needs_send(), public.tg_portal_doc_sent(), public._portal_paper_wait(uuid, text), public._portal_paper_ok(uuid, uuid, text), public._portal_stage(text), public._portal_take_back_old(int, uuid), public._portal_put_back_old(int) from public, anon, authenticated;
select public._portal_take_back_old(3802, t.id) from public.tenants t where public.is_rks_tenant(t.id);
insert into public._functions_before (migration, signature, body) values (3802, '(done)', 'select 1');
notify pgrst, 'reload schema';
