-- 1580 (19 Dec 2026, change 8 of 11): "Approved by system" line on mails that carry a document which passed a system check.
-- His words: "no i just need Approved by system in mails that contain documents which are approved by the system for example checked
-- and approved to be right by the system like a bl draft is checked against the si draft received etc etc".
-- Approved: line only on mails with a document that passed a system check, naming what it was checked against.
-- Failed check = no line, staff see the mismatch before send. Plain mails: no line. RKS only (is_rks_tenant).
--
-- Mails that carry a document at RKS today, and what this does to each:
--   * HBL draft to the customer (notification_outbox 'hbl_draft_sent', queued by rks_send_hbl_draft_to_portal):
--     the line "Approved by system: HBL draft checked against the SI." when the newest SI and this HBL draft were compared on the
--     Documents tab and every field matched. The compare runs in the browser; its result is now kept in doc_system_checks.
--   * Tax Invoice message (Send on the invoice): the line "Approved by system: checked against proforma <no> [and its receipts]."
--     when the Tax Invoice was made in the ERP from that proforma and the TDS check (invoice_tds_block, 1520) has nothing against it.
-- Nothing about how mail is queued or sent changes. Arrival notice and DO letter have no mail in the ERP yet, so they get no line.

create table if not exists public.doc_system_checks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null,
  doc_file_id uuid not null,
  check_kind text not null check (check_kind in ('hbl_draft_vs_si')),
  against_file_ids uuid[] not null,
  passed boolean not null,
  mismatches jsonb not null default '[]'::jsonb,
  checked_at timestamptz not null default now(),
  checked_by uuid default auth.uid(),
  unique (doc_file_id, check_kind)
);
create index if not exists doc_system_checks_ff on public.doc_system_checks (tenant_id, ff_shipment_id);
alter table public.doc_system_checks enable row level security;
drop policy if exists "doc system checks read" on public.doc_system_checks;
create policy "doc system checks read" on public.doc_system_checks for select to authenticated using (tenant_id = (select public.auth_tenant_id()));
revoke insert, update, delete on public.doc_system_checks from anon, authenticated;

-- Keep the result of a check (the Documents tab calls this each time the SI against HBL draft compare finishes).
create or replace function public.record_doc_check(p_doc_file uuid, p_kind text, p_against uuid[], p_passed boolean, p_mismatches jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); d public.ff_doc_files%rowtype; a public.ff_doc_files%rowtype;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then return; end if;
  if not public.acc_gate('rb.documents.view', public.auth_role() in ('admin', 'ops', 'documentation')) then
    raise exception 'You do not have access to documents.' using errcode = 'insufficient_privilege';
  end if;
  if p_kind is distinct from 'hbl_draft_vs_si' then raise exception 'Unknown check.' using errcode = 'invalid_parameter_value'; end if;
  select * into d from public.ff_doc_files where id = p_doc_file and tenant_id = v_t and deleted_at is null;
  if not found or d.slot <> 'HBL_DRAFT' then raise exception 'That HBL draft does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(array_length(p_against, 1), 0) <> 1 then raise exception 'Give the one SI the draft was checked against.' using errcode = 'invalid_parameter_value'; end if;
  select * into a from public.ff_doc_files where id = p_against[1] and tenant_id = v_t and deleted_at is null;
  if not found or a.slot <> 'SI' or a.ff_shipment_id <> d.ff_shipment_id then raise exception 'That SI is not on this booking.' using errcode = 'no_data_found'; end if;
  insert into public.doc_system_checks (tenant_id, ff_shipment_id, doc_file_id, check_kind, against_file_ids, passed, mismatches, checked_at, checked_by)
  values (v_t, d.ff_shipment_id, d.id, p_kind, p_against, coalesce(p_passed, false), coalesce(p_mismatches, '[]'::jsonb), now(), auth.uid())
  on conflict (doc_file_id, check_kind) do update
    set against_file_ids = excluded.against_file_ids, passed = excluded.passed, mismatches = excluded.mismatches,
        checked_at = excluded.checked_at, checked_by = excluded.checked_by;
end $$;
revoke all on function public.record_doc_check(uuid, text, uuid[], boolean, jsonb) from public, anon;
grant execute on function public.record_doc_check(uuid, text, uuid[], boolean, jsonb) to authenticated;

-- The line for an HBL draft, or null. Valid only while the draft and the SI it was checked against are both still the newest versions.
create or replace function public._hbl_draft_check(p_tenant uuid, p_doc_file uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with d as (
    select f.* from public.ff_doc_files f
     where f.id = p_doc_file and f.tenant_id = p_tenant and f.slot = 'HBL_DRAFT' and f.deleted_at is null and coalesce(f.status, '') <> 'Superseded'
  ), si as (
    select s.id from public.ff_doc_files s join d on s.ff_shipment_id = d.ff_shipment_id
     where s.tenant_id = p_tenant and s.slot = 'SI' and s.deleted_at is null and coalesce(s.status, '') <> 'Superseded'
     order by s.version desc limit 1
  ), c as (
    select x.* from public.doc_system_checks x join d on x.doc_file_id = d.id where x.check_kind = 'hbl_draft_vs_si'
  )
  select case
    when not exists (select 1 from d) or not exists (select 1 from si) or not exists (select 1 from c) then jsonb_build_object('line', null)
    when (select against_file_ids from c) <> array[(select id from si)] then
      jsonb_build_object('line', null, 'failed', 'A newer SI was uploaded after the check. Open Documents so the HBL draft is checked again.')
    when (select passed from c) then jsonb_build_object('line', 'Approved by system: HBL draft checked against the SI.')
    when jsonb_array_length((select mismatches from c)) > 0 then
      jsonb_build_object('line', null, 'failed', 'The HBL draft does not match the SI: ' ||
        (select string_agg(value, ', ') from jsonb_array_elements_text((select mismatches from c))) || '.')
    else jsonb_build_object('line', null, 'failed', 'The SI or the HBL draft could not be read, so it was checked by eye, not by the system.')
  end
$$;
revoke all on function public._hbl_draft_check(uuid, uuid) from public, anon, authenticated;

-- For the Send box: {line} when the document passed its check, {failed} with the reason when it did not, {line: null} when no check exists.
create or replace function public.system_check_line(p_table text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); i public.invoices%rowtype; v_block text;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then return jsonb_build_object('line', null); end if;
  if p_table = 'invoices' then
    select * into i from public.invoices where id = p_id and tenant_id = v_t;
    if not found or i.type <> 'AR' or coalesce(i.doc_kind, '') <> 'Tax Invoice' or i.locked_at is null or not coalesce(i.made_in_erp, false)
       or nullif(trim(i.proforma_no), '') is null then
      return jsonb_build_object('line', null);
    end if;
    v_block := public.invoice_tds_block(i.id);
    if v_block is not null then return jsonb_build_object('line', null, 'failed', v_block); end if;
    return jsonb_build_object('line', 'Approved by system: checked against proforma ' || trim(i.proforma_no)
      || case when exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id) then ' and its receipts' else '' end || '.');
  elsif p_table = 'ff_doc_files' then
    return public._hbl_draft_check(v_t, p_id);
  end if;
  return jsonb_build_object('line', null);
end $$;
revoke all on function public.system_check_line(text, uuid) from public, anon;
grant execute on function public.system_check_line(text, uuid) to authenticated;

-- The HBL draft mail to the customer: same as before (live text, W3 0652), plus the line when the draft passed its check.
create or replace function public.rks_send_hbl_draft_to_portal(p_file uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare f public.ff_doc_files%rowtype; v_me text; v_id uuid; v_t uuid := public.auth_tenant_id(); s public.ff_shipments%rowtype; u record; v_n int := 0;
  v_line text; -- 1580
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
  select * into s from public.ff_shipments where id = f.ff_shipment_id;
  if public.is_rks_tenant(v_t) then v_line := public._hbl_draft_check(v_t, f.id) ->> 'line'; end if; -- 1580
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
              || 'RKS Global Logistics'
              || coalesce(E'\n\n' || v_line, ''), -- 1580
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
