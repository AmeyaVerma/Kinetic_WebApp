-- Spec v3 Phase 11: approvals, audit, alerts, list rules, financial year close, Bin, monthly export.
-- Reuses: approvals + guard_approval_decision (0072 and later), notifications/notification_prefs (0175), soft delete columns
-- (ff_shipments, invoices, ff_doc_files), audit_log (0006), export_log. Nothing here sends an email: every email job is OFF.

------------------------------------------------------------ 1. approvals: one more type, and a rejection always needs a reason
alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array[
  'bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request',
  'booking_field_edit','ff_field_edit','party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real',
  'hs_code_addition','document_request','amendment_request','master_change','mark_as_paid','document_fee_change','quotation_margin',
  'vendor_bill_variance','discount','invoice_release','identity_change','hazardous_cargo','booking_delete','invoice_note',
  'agent_charges','soa_reopen','soa_no_carry','detention_waiver_early']));

create or replace function public.guard_approval_decision() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_self boolean;
begin
  if old.status = 'Pending' and new.status in ('Approved', 'Rejected') then
    if auth.uid() is null then return new; end if;
    if new.status = 'Rejected' and coalesce(trim(new.reject_reason), '') = '' then
      raise exception 'A rejection needs a reason.' using errcode = 'restrict_violation';
    end if;
    select name into v_me from public.profiles where id = auth.uid();
    v_self := lower(trim(coalesce(v_me, ''))) = lower(trim(old.requested_by));
    if v_self and new.status = 'Rejected' then
      new.decided_by := v_me; new.decided_at := coalesce(new.decided_at, now()); return new;
    end if;
    if not public.is_approver() then raise exception 'Only an Admin or an Approver can decide an approval.' using errcode = 'insufficient_privilege'; end if;
    if v_self or (old.requested_by_user is not null and old.requested_by_user = auth.uid()) then
      raise exception 'You cannot decide your own request.' using errcode = 'restrict_violation';
    end if;
    new.decided_by := v_me; new.decided_at := coalesce(new.decided_at, now());
  end if;
  return new;
end $$;

-- the rules, one place, so the page and the tests read the same list
create or replace function public.approval_matrix() returns table (entity_type text, label text, second_admin boolean)
language sql stable security definer set search_path to 'public' as $$
  select * from (values
    ('invoice_release','Release before payment',false),
    ('hazardous_cargo','Hazardous booking',false),
    ('booking_field_edit','Edit a locked document field (new version)',false),
    ('invoice_note','Credit and debit notes',false),
    ('credit_note','Invoice change',false),
    ('agent_charges','Change to agreed charges',true),
    ('master_change','New master record',false),
    ('soa_reopen','Reopen a Completed SOA',true),
    ('soa_no_carry','Do not carry forward an SOA balance',true),
    ('booking_delete','Delete a booking',true),
    ('detention_waiver_early','Early release of a detention waiver',false),
    ('quotation_margin','Quotation margin below zero',false),
    ('vendor_bill_variance','Vendor bills',false),
    ('mark_as_paid','Payments',false),
    ('portal_account','Portal logins',false)
  ) v(entity_type, label, second_admin) where public.auth_tenant_id() is not null
$$;
revoke all on function public.approval_matrix() from public, anon;
grant execute on function public.approval_matrix() to authenticated;

-- a person who has to decide, and the oldest request waiting, for the ageing alert
create or replace function public.request_detention_waiver_release(p_ref text, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_ref text := nullif(trim(p_ref), '');
begin
  if public.auth_role() not in ('admin','ops','documentation','finance','sales') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_ref is null or coalesce(trim(p_reason), '') = '' then raise exception 'A booking reference and a reason are required.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if exists (select 1 from public.approvals where entity_type = 'detention_waiver_early' and entity_ref = v_ref and status = 'Pending') then
    raise exception 'A request for this booking is already waiting.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (public.auth_tenant_id(), 'detention_waiver_early', v_ref, v_ref, 'Release the detention waiver early on ' || v_ref || ': ' || trim(p_reason), coalesce(v_me, 'User'), 'Pending', jsonb_build_object('reason', trim(p_reason)));
end $$;
revoke all on function public.request_detention_waiver_release(text, text) from public, anon;
grant execute on function public.request_detention_waiver_release(text, text) to authenticated;

------------------------------------------------------------ 2. audit: more event names, History for one record
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action = any (array['INSERT','UPDATE','DELETE','BL_SIGNED','SIGNING_PIN_SET','SIGNING_PIN_FAILED','SIGNING_LOCKED_OUT','DOCUMENT_DOWNLOADED','VIEW_AS','ZOHO_CONNECTED','ZOHO_DISCONNECTED','BIN_RESTORED','BIN_PURGED','PERIOD_CLOSED','PERIOD_REOPENED','MONTHLY_EXPORT']));

-- the History tab: Admin only (I6), rows for one record, newest first
create or replace function public.record_history(p_table text, p_record uuid) returns table (id uuid, table_name text, action text, actor_name text, actor_role text, changed_at timestamptz, old_data jsonb, new_data jsonb)
language sql stable security definer set search_path to 'public' as $$
  select a.id, a.table_name, a.action, (select p.name from public.profiles p where p.id = a.actor_id), a.actor_role, a.changed_at, a.old_data, a.new_data
    from public.audit_log a
   where public.auth_role() = 'admin' and a.tenant_id = public.auth_tenant_id() and a.record_id = p_record and a.table_name = p_table
   order by a.changed_at desc limit 300
$$;
revoke all on function public.record_history(text, uuid) from public, anon;
grant execute on function public.record_history(text, uuid) to authenticated;

create or replace function public.audit_event(p_action text, p_table text, p_record uuid, p_data jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
  values (public.auth_tenant_id(), p_table, p_record, p_action, auth.uid(), public.auth_role(), p_data);
end $$;
revoke all on function public.audit_event(text, text, uuid, jsonb) from public, anon, authenticated;

------------------------------------------------------------ 3. alerts (D7 / I7), worked out on the server from live data, per role, honouring each person's choices
create or replace function public.rks_alerts() returns table (kind text, severity text, title text, body text, link text, ref_key text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_admin boolean; v_fin boolean; v_ops boolean;
begin
  if v_ten is null or auth.uid() is null or not public.is_rks_tenant(v_ten) then return; end if;
  v_admin := v_role = 'admin'; v_fin := v_role in ('admin','finance'); v_ops := v_role in ('admin','ops','documentation','sales','management');
  return query
  with raw as (
    -- free days ending: discharge (POD ETA or ETA) + free days falls in the next 2 days, not yet out of charge
    select 'free_days_ending'::text k, 'amber'::text s, 'Free days ending on ' || f.ref t,
           'Free days end ' || to_char(coalesce(f.pod_eta, f.eta)::date + f.free_days, 'DD Mon YYYY') b, '/freight/' || f.id l, 'fd-' || f.id k2
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and coalesce(f.lc_closed, false) = false and coalesce(f.out_of_charge, false) = false
       and f.free_days is not null and coalesce(f.pod_eta, f.eta) is not null
       and coalesce(f.pod_eta, f.eta)::date + f.free_days between current_date and current_date + 2
    union all
    -- ETA changed in the last 3 days (from the audit trail)
    select 'eta_changed', 'amber', 'ETA changed on ' || f.ref,
           'Was ' || coalesce(to_char((a.old_data ->> 'eta')::timestamptz, 'DD Mon'), '-') || ', now ' || coalesce(to_char((a.new_data ->> 'eta')::timestamptz, 'DD Mon'), '-'), '/freight/' || f.id, 'eta-' || a.id
      from public.audit_log a join public.ff_shipments f on f.id = a.record_id
     where v_ops and a.tenant_id = v_ten and a.table_name = 'ff_shipments' and a.action = 'UPDATE' and a.changed_at > now() - interval '3 days'
       and f.deleted_at is null and (a.old_data ->> 'eta') is distinct from (a.new_data ->> 'eta') and (a.old_data ->> 'eta') is not null
    union all
    -- lifecycle step not updated for 7 days
    select 'lifecycle_stale', 'amber', f.ref || ' has not moved for 7 days', 'Last step ' || coalesce(f.lc_last_step, 'none') || ' on ' || coalesce(to_char(f.lc_last_at, 'DD Mon'), 'a long time ago'), '/freight/' || f.id, 'lc-' || f.id
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and coalesce(f.lc_closed, false) = false and coalesce(f.on_hold, false) = false
       and coalesce(f.lc_last_at, f.created_at) < now() - interval '7 days' and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
    union all
    -- invoice unpaid: due date, +7, +15, +30 days, to Finance then Admin
    select 'invoice_unpaid', case when current_date - i.due_date >= 15 then 'red' else 'amber' end,
           coalesce(i.erp_ref, i.invoice_no) || ' unpaid, ' || (current_date - i.due_date) || ' days past due',
           coalesce(i.party_name, '') || ' · ' || i.currency || ' ' || coalesce(i.grand_total, 0)::text,
           '/accounts', 'inv-' || i.id || '-' || (case when current_date - i.due_date >= 30 then 30 when current_date - i.due_date >= 15 then 15 when current_date - i.due_date >= 7 then 7 else 0 end)
      from public.invoices i
     where v_fin and i.tenant_id = v_ten and i.deleted_at is null and i.doc_kind = 'Tax Invoice' and i.paid_at is null and coalesce(i.status, '') <> 'Cancelled'
       and i.due_date is not null and i.due_date <= current_date
    union all
    -- approval waiting (immediately, then every day it is still waiting)
    select 'approval_waiting', case when current_date - a.requested_at::date >= 3 then 'red' else 'amber' end, 'Approval waiting: ' || coalesce(a.summary, a.entity_type),
           'Asked by ' || a.requested_by || ', waiting ' || (current_date - a.requested_at::date) || ' day(s)', '/approvals', 'ap-' || a.id || '-' || current_date
      from public.approvals a
     where public.is_approver() and a.tenant_id = v_ten and a.status = 'Pending' and coalesce(a.requested_by_user, '00000000-0000-0000-0000-000000000000'::uuid) <> auth.uid()
    union all
    -- a document the next step needs: hazardous cargo with no MSDS
    select 'document_missing', 'amber', 'MSDS missing on ' || f.ref, 'Hazardous cargo cannot move to the next step without it', '/freight/' || f.id, 'doc-' || f.id
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and coalesce(f.lc_closed, false) = false and coalesce(f.hazmat_status, '') not in ('', 'None', 'Not hazardous', 'No') and f.msds_path is null
    union all
    -- a failed Zoho push
    select 'zoho_failed', 'red', 'Zoho push failed for ' || coalesce(i.erp_ref, i.invoice_no), coalesce(i.zoho_exception_reason, 'Tried ' || i.zoho_push_attempts || ' time(s)'), '/accounts', 'zoho-' || i.id
      from public.invoices i
     where v_fin and i.tenant_id = v_ten and i.deleted_at is null and coalesce(i.zoho_push_attempts, 0) > 0 and i.zoho_pushed_at is null and i.zoho_invoice_id is null and coalesce(i.zoho_exception_reason, '') = ''
    union all
    -- quotes about to expire (digest content)
    select 'quote_expiring', 'amber', 'Quote ' || q.quote_no || ' expires ' || to_char(q.valid_until, 'DD Mon'), coalesce(q.customer_name, ''), '/freight/quotations', 'q-' || q.id
      from public.quotations q
     where v_ops and q.tenant_id = v_ten and q.valid_until between current_date and current_date + 3 and coalesce(q.status, '') in ('Draft', 'Sent', 'Open')
  )
  select r.k, r.s, r.t, r.b, r.l, r.k2 from raw r
   where v_admin and public.notify_critical(r.k)   -- Admin alerts cannot be switched off
      or not exists (select 1 from public.notification_prefs p where p.tenant_id = v_ten and p.user_id = auth.uid() and p.type = r.k and p.enabled = false);
end $$;
revoke all on function public.rks_alerts() from public, anon;
grant execute on function public.rks_alerts() to authenticated;

-- a person's own choices: reuse set_notification_pref (0175) with the new alert types; Admin alerts stay locked on
create or replace function public.notify_critical(p_type text) returns boolean language sql immutable as $$ select p_type in ('approval_waiting', 'page_error', 'invoice_unpaid', 'zoho_failed') $$;

create or replace function public.set_notification_pref(p_type text, p_enabled boolean, p_email boolean) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id();
begin
  if p_type not in ('work_assigned', 'request_decided', 'work_due_soon', 'work_overdue', 'approval_waiting', 'member_joined', 'member_suspended', 'record_deleted', 'soa_reopened', 'payment_paid', 'page_error',
                    'free_days_ending', 'eta_changed', 'lifecycle_stale', 'invoice_unpaid', 'document_missing', 'zoho_failed', 'quote_expiring') then
    raise exception 'Unknown notification type.' using errcode = 'restrict_violation';
  end if;
  if not p_enabled and public.notify_critical(p_type) and public.auth_role() = 'admin' then raise exception 'This alert cannot be switched off for Admins.' using errcode = 'restrict_violation'; end if;
  insert into public.notification_prefs (tenant_id, user_id, type, enabled, email_enabled) values (v_ten, auth.uid(), p_type, p_enabled, coalesce(p_email, false))
  on conflict (tenant_id, user_id, type) do update set enabled = excluded.enabled, email_enabled = excluded.email_enabled;
end $fn$;

------------------------------------------------------------ 4. email jobs: built, OFF. They only queue rows, only when the switch is on, and a browser cannot call them. No sender exists.
insert into public.security_settings (key, value) values ('alert_emails', 'false'::jsonb), ('overdue_emails', 'false'::jsonb), ('monthly_export_email', 'false'::jsonb), ('accounts_email', '""'::jsonb)
on conflict (key) do nothing;

create table if not exists public.email_queue (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  kind text not null check (kind in ('daily_digest','overdue_reminder','monthly_export')),
  to_address text not null,
  subject text not null,
  body text not null,
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (tenant_id, dedupe_key)
);
alter table public.email_queue enable row level security;
create policy "admin reads email queue" on public.email_queue for select using (public.auth_role() = 'admin' and tenant_id = public.auth_tenant_id());

create or replace function public._setting_on(p_key text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select (value)::text = 'true' from public.security_settings where key = p_key), false)
$$;
revoke all on function public._setting_on(text) from public, anon, authenticated;

-- 9:00 IST daily digest (a scheduler would call this at 03:30 UTC; none is attached)
create or replace function public.digest_email_run() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare t record; m record; n integer := 0; v_approvals int; v_overdue int; v_cut int; v_quotes int;
begin
  if not public._setting_on('alert_emails') then return 0; end if;
  for t in select id from public.tenants loop
    continue when not public.is_rks_tenant(t.id);
    select count(*) into v_approvals from public.approvals where tenant_id = t.id and status = 'Pending';
    select count(*) into v_overdue from public.invoices where tenant_id = t.id and deleted_at is null and doc_kind = 'Tax Invoice' and paid_at is null and coalesce(status, '') <> 'Cancelled' and due_date < current_date;
    select count(*) into v_cut from public.ff_shipments where tenant_id = t.id and deleted_at is null and coalesce(departed, false) = false and least(coalesce(planned_si_cutoff, 'infinity'), coalesce(planned_cy_cutoff, 'infinity'), coalesce(planned_gate_close, 'infinity')) between now() and now() + interval '3 days';
    select count(*) into v_quotes from public.quotations where tenant_id = t.id and valid_until between current_date and current_date + 3;
    for m in select u.email from public.memberships mm join auth.users u on u.id = mm.user_id join public.profiles p on p.id = mm.user_id where mm.tenant_id = t.id and p.status = 'Active' and u.email is not null loop
      insert into public.email_queue (tenant_id, kind, to_address, subject, body, dedupe_key)
      values (t.id, 'daily_digest', m.email, 'RKS daily digest ' || to_char(current_date, 'DD Mon YYYY'),
        'Approvals waiting: ' || v_approvals || E'\nOverdue invoices: ' || v_overdue || E'\nCut-offs in the next 3 days: ' || v_cut || E'\nQuotes expiring: ' || v_quotes, 'digest-' || current_date || '-' || m.email)
      on conflict do nothing;
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function public.digest_email_run() from public, anon, authenticated;

-- overdue reminders to the internal Accounts address at 1, 7 and 15 days past due
create or replace function public.overdue_reminder_run() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare r record; n integer := 0; v_to text;
begin
  if not public._setting_on('overdue_emails') then return 0; end if;
  select trim(both '"' from value::text) into v_to from public.security_settings where key = 'accounts_email';
  if coalesce(v_to, '') = '' then return 0; end if;
  for r in select i.tenant_id, i.id, coalesce(i.erp_ref, i.invoice_no) num, i.party_name, i.currency, i.grand_total, (current_date - i.due_date) d
             from public.invoices i where public.is_rks_tenant(i.tenant_id) and i.deleted_at is null and i.doc_kind = 'Tax Invoice' and i.paid_at is null and coalesce(i.status, '') <> 'Cancelled' and (current_date - i.due_date) in (1, 7, 15) loop
    insert into public.email_queue (tenant_id, kind, to_address, subject, body, dedupe_key)
    values (r.tenant_id, 'overdue_reminder', v_to, 'Overdue ' || r.d || ' days: ' || r.num, r.party_name || ' owes ' || r.currency || ' ' || coalesce(r.grand_total, 0) || ' on ' || r.num || '. For Accounts only; nothing is sent to the customer.', 'overdue-' || r.id || '-' || r.d)
    on conflict do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.overdue_reminder_run() from public, anon, authenticated;

------------------------------------------------------------ 5. Bin (I11): Admin only; restore any time; permanent removal only from here, with a reason
create or replace function public.bin_list() returns table (kind text, id uuid, label text, detail text, deleted_at timestamptz, deleted_reason text)
language sql stable security definer set search_path to 'public' as $$
  select * from (
    select 'booking'::text, f.id, f.ref, coalesce(f.customer_name, ''), f.deleted_at, f.deleted_reason from public.ff_shipments f where f.tenant_id = public.auth_tenant_id() and f.deleted_at is not null
    union all
    select 'invoice', i.id, coalesce(i.erp_ref, i.invoice_no), i.doc_kind || ' · ' || coalesce(i.party_name, ''), i.deleted_at, i.delete_reason from public.invoices i where i.tenant_id = public.auth_tenant_id() and i.deleted_at is not null
    union all
    select 'document', d.id, d.file_name, d.slot, d.deleted_at, d.delete_reason from public.ff_doc_files d where d.tenant_id = public.auth_tenant_id() and d.deleted_at is not null
  ) x(kind, id, label, detail, deleted_at, deleted_reason)
  where public.auth_role() = 'admin' order by deleted_at desc
$$;
revoke all on function public.bin_list() from public, anon;
grant execute on function public.bin_list() to authenticated;

create or replace function public.bin_restore(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can open the Bin.' using errcode = 'insufficient_privilege'; end if;
  if p_kind = 'booking' then
    update public.ff_shipments set deleted_at = null, deleted_by = null, deleted_reason = null where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null;
  elsif p_kind = 'invoice' then
    perform set_config('app.erp_invoice_fn', '1', true);
    update public.invoices set deleted_at = null, deleted_by = null, delete_reason = null where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null;
  elsif p_kind = 'document' then
    update public.ff_doc_files set deleted_at = null, deleted_by = null, deleted_by_name = null, delete_reason = null where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null;
  else raise exception 'Unknown kind.' using errcode = 'restrict_violation'; end if;
  get diagnostics n = row_count;
  perform set_config('app.erp_invoice_fn', '', true);
  if n = 0 then raise exception 'That record is not in the Bin.' using errcode = 'no_data_found'; end if;
  perform public.audit_event('BIN_RESTORED', 'bin:' || p_kind, p_id, jsonb_build_object('kind', p_kind));
end $$;
revoke all on function public.bin_restore(text, uuid) from public, anon;
grant execute on function public.bin_restore(text, uuid) to authenticated;

create or replace function public.bin_purge(p_kind text, p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can open the Bin.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to remove a record for good.' using errcode = 'restrict_violation'; end if;
  perform public.audit_event('BIN_PURGED', 'bin:' || p_kind, p_id, jsonb_build_object('kind', p_kind, 'reason', trim(p_reason)));
  if p_kind = 'booking' then
    delete from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null;
  elsif p_kind = 'invoice' then
    perform set_config('app.erp_invoice_fn', '1', true);
    delete from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null and doc_kind <> 'Tax Invoice';
  elsif p_kind = 'document' then
    delete from public.ff_doc_files where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null;
  else raise exception 'Unknown kind.' using errcode = 'restrict_violation'; end if;
  get diagnostics n = row_count;
  perform set_config('app.erp_invoice_fn', '', true);
  if n = 0 then raise exception 'That record cannot be removed (not in the Bin, or it is a Tax Invoice).' using errcode = 'no_data_found'; end if;
end $$;
revoke all on function public.bin_purge(text, uuid, text) from public, anon;
grant execute on function public.bin_purge(text, uuid, text) to authenticated;

------------------------------------------------------------ 6. financial year close (I9)
create table if not exists public.period_closes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  kind text not null check (kind in ('month','year')),
  period_start date not null,
  period_end date not null,
  status text not null default 'Closed' check (status in ('Closed','Reopened')),
  closed_by text, closed_at timestamptz not null default now(),
  reopened_by text, reopened_at timestamptz, reopen_reason text,
  unique (tenant_id, kind, period_start)
);
alter table public.period_closes enable row level security;
create policy "admin and finance read periods" on public.period_closes for select using (public.auth_role() in ('admin','finance') and tenant_id = public.auth_tenant_id());
create trigger period_closes_audit after insert or update or delete on public.period_closes for each row execute function public.audit_row_change();

create or replace function public.period_is_closed(p_tenant uuid, p_date date) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select p_date is not null and exists (select 1 from public.period_closes c where c.tenant_id = p_tenant and c.status = 'Closed' and p_date between c.period_start and c.period_end)
$$;
revoke all on function public.period_is_closed(uuid, date) from public, anon;
grant execute on function public.period_is_closed(uuid, date) to authenticated;

create or replace function public.close_period(p_kind text, p_start date) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_end date; v_id uuid; v_me text; v_months int;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can close a period.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_kind = 'month' then
    p_start := date_trunc('month', p_start)::date; v_end := (p_start + interval '1 month' - interval '1 day')::date;
  elsif p_kind = 'year' then
    if extract(month from p_start) <> 4 or extract(day from p_start) <> 1 then raise exception 'A financial year starts on 1 April.' using errcode = 'restrict_violation'; end if;
    v_end := (p_start + interval '1 year' - interval '1 day')::date;
    select count(*) into v_months from public.period_closes where tenant_id = v_ten and kind = 'month' and status = 'Closed' and period_start between p_start and v_end;
    if v_months < 12 then raise exception 'Close every month of the year first (% of 12 closed).', v_months using errcode = 'restrict_violation'; end if;
  else raise exception 'Close a month or a year.' using errcode = 'restrict_violation'; end if;
  if v_end >= current_date then raise exception 'A period can be closed only after its last day has passed.' using errcode = 'restrict_violation'; end if;
  insert into public.period_closes (tenant_id, kind, period_start, period_end, status, closed_by, closed_at) values (v_ten, p_kind, p_start, v_end, 'Closed', coalesce(v_me, 'Admin'), now())
  on conflict (tenant_id, kind, period_start) do update set status = 'Closed', closed_by = coalesce(v_me, 'Admin'), closed_at = now()
  where public.period_closes.status = 'Reopened'
  returning id into v_id;
  if v_id is null then raise exception 'That period is already closed.' using errcode = 'restrict_violation'; end if;
  perform public.audit_event('PERIOD_CLOSED', 'period_closes', v_id, jsonb_build_object('kind', p_kind, 'start', p_start, 'end', v_end));
  return v_id;
end $$;
revoke all on function public.close_period(text, date) from public, anon;
grant execute on function public.close_period(text, date) to authenticated;

create or replace function public.reopen_period(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare c public.period_closes%rowtype; v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can reopen a period.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reopen a period.' using errcode = 'restrict_violation'; end if;
  select * into c from public.period_closes where id = p_id and tenant_id = public.auth_tenant_id() and status = 'Closed';
  if not found then raise exception 'That period is not closed.' using errcode = 'no_data_found'; end if;
  if c.kind = 'month' and exists (select 1 from public.period_closes y where y.tenant_id = c.tenant_id and y.kind = 'year' and y.status = 'Closed' and c.period_start between y.period_start and y.period_end) then
    raise exception 'Reopen the financial year first.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.period_closes set status = 'Reopened', reopened_by = coalesce(v_me, 'Admin'), reopened_at = now(), reopen_reason = trim(p_reason) where id = p_id;
  perform public.audit_event('PERIOD_REOPENED', 'period_closes', p_id, jsonb_build_object('reason', trim(p_reason), 'start', c.period_start, 'end', c.period_end));
end $$;
revoke all on function public.reopen_period(uuid, text) from public, anon;
grant execute on function public.reopen_period(uuid, text) to authenticated;

-- the lock: a closed period rejects any change to what is dated inside it
create or replace function public.tg_period_lock() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_old date; v_new date; v_tenant uuid;
begin
  if tg_table_name = 'invoices' then
    if tg_op <> 'INSERT' then v_old := coalesce(old.invoice_date, old.created_at::date); v_tenant := old.tenant_id; end if;
    if tg_op <> 'DELETE' then v_new := coalesce(new.invoice_date, new.created_at::date); v_tenant := new.tenant_id; end if;
  elsif tg_table_name = 'ff_shipments' then
    -- a booking is locked once it is finished (closed) and was made inside a closed period; a live shipment is never frozen mid-voyage
    if tg_op <> 'INSERT' and coalesce(old.lc_closed, false) then v_old := old.created_at::date; v_tenant := old.tenant_id; end if;
    if tg_op = 'UPDATE' and coalesce(new.lc_closed, false) and coalesce(old.lc_closed, false) then v_new := new.created_at::date; end if;
  elsif tg_table_name = 'soa_giveback' then
    select m.month, m.tenant_id into v_old, v_tenant from public.soa_months m where m.id = case when tg_op = 'INSERT' then new.soa_id else old.soa_id end;
    v_new := v_old;
  end if;
  if tg_op = 'UPDATE' and tg_table_name = 'ff_shipments' and (old.deleted_at is distinct from new.deleted_at) then v_new := null; end if;
  if (v_old is not null and public.period_is_closed(v_tenant, v_old)) or (v_new is not null and public.period_is_closed(v_tenant, v_new)) then
    raise exception 'This record is dated in a closed period. Ask an Admin to reopen the period first.' using errcode = 'restrict_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists aa_period_lock on public.invoices;
create trigger aa_period_lock before insert or update or delete on public.invoices for each row execute function public.tg_period_lock();
drop trigger if exists aa_period_lock on public.ff_shipments;
create trigger aa_period_lock before update or delete on public.ff_shipments for each row execute function public.tg_period_lock();
drop trigger if exists aa_period_lock on public.soa_giveback;
create trigger aa_period_lock before insert or update or delete on public.soa_giveback for each row execute function public.tg_period_lock();

------------------------------------------------------------ 7. monthly export (I11.4): files go to a private Admin-only bucket; the email is queued only when its switch is on
insert into storage.buckets (id, name, public) values ('monthly-exports', 'monthly-exports', false) on conflict (id) do nothing;
create policy "monthly exports admin read" on storage.objects for select using (bucket_id = 'monthly-exports' and public.auth_role() = 'admin');
create policy "monthly exports admin write" on storage.objects for insert with check (bucket_id = 'monthly-exports' and public.auth_role() = 'admin');

create table if not exists public.monthly_exports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  month date not null,
  file_path text not null,
  row_count integer,
  made_by text, made_at timestamptz not null default now()
);
alter table public.monthly_exports enable row level security;
create policy "admin reads monthly exports" on public.monthly_exports for select using (public.auth_role() = 'admin' and tenant_id = public.auth_tenant_id());

create or replace function public.log_monthly_export(p_month date, p_path text, p_rows integer) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_to text; v_id uuid;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can run the monthly export.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.monthly_exports (tenant_id, month, file_path, row_count, made_by) values (public.auth_tenant_id(), date_trunc('month', p_month)::date, p_path, p_rows, v_me) returning id into v_id;
  perform public.audit_event('MONTHLY_EXPORT', 'monthly_exports', v_id, jsonb_build_object('month', p_month, 'path', p_path, 'rows', p_rows));
  if public._setting_on('monthly_export_email') then
    select u.email into v_to from auth.users u where u.id = auth.uid();
    if v_to is not null then
      insert into public.email_queue (tenant_id, kind, to_address, subject, body, dedupe_key)
      values (public.auth_tenant_id(), 'monthly_export', v_to, 'RKS monthly export ' || to_char(p_month, 'Mon YYYY'), 'The export is stored at ' || p_path, 'export-' || v_id) on conflict do nothing;
    end if;
  end if;
end $$;
revoke all on function public.log_monthly_export(date, text, integer) from public, anon;
grant execute on function public.log_monthly_export(date, text, integer) to authenticated;
