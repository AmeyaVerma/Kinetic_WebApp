-- REQ-133: a change to a customer's or agent's legal name, GSTIN, PAN or bank details
-- needs an uploaded supporting document and an approval. The old value, the new value
-- and the document stay on record. Direct edits of those fields are refused.

create table if not exists public.identity_changes (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default public.auth_tenant_id(),
  subject      text not null check (subject in ('party', 'agent')),
  subject_id   uuid not null,
  field        text not null,
  old_value    text,
  new_value    text not null,
  doc_path     text not null check (length(trim(doc_path)) > 0),
  requested_by text,
  decided_by   text,
  decided_at   timestamptz,
  reject_reason text,
  status       text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected')),
  approval_id  uuid,
  created_at   timestamptz not null default now()
);
alter table public.identity_changes enable row level security;
drop policy if exists "read identity changes" on public.identity_changes;
create policy "read identity changes" on public.identity_changes for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_staff());
-- no direct writes: requests and decisions use the functions below

alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array[
  'bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request',
  'booking_field_edit','ff_field_edit','party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real',
  'hs_code_addition','document_request','amendment_request','master_change','mark_as_paid','document_fee_change',
  'quotation_margin','vendor_bill_variance','discount','invoice_release','identity_change']));

create or replace function public.request_identity_change(p_subject text, p_id uuid, p_field text, p_new text, p_doc text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_old text; v_id uuid; v_aid uuid; v_me text; v_label text; v_tenant uuid := public.auth_tenant_id();
begin
  if not public.can_write_masters() then raise exception 'You cannot request this change.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_doc), '') = '' then raise exception 'Upload the supporting document first (for example the registration certificate or a bank letter).' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_new), '') = '' then raise exception 'Enter the new value.' using errcode = 'restrict_violation'; end if;
  if p_subject = 'party' then
    if p_field not in ('legal_name', 'gstin', 'pan') then raise exception '% cannot be changed this way.', p_field using errcode = 'restrict_violation'; end if;
    execute format('select %I::text, coalesce(display_name, legal_name) from public.parties where id = $1 and tenant_id = $2', p_field) into v_old, v_label using p_id, v_tenant;
  elsif p_subject = 'agent' then
    if p_field not in ('name', 'pan', 'bank_name', 'bank_account', 'bank_ifsc', 'bank_swift') then raise exception '% cannot be changed this way.', p_field using errcode = 'restrict_violation'; end if;
    execute format('select %I::text, name from public.agents where id = $1 and tenant_id = $2', p_field) into v_old, v_label using p_id, v_tenant;
  else
    raise exception 'Unknown record type.' using errcode = 'restrict_violation';
  end if;
  if v_label is null then raise exception 'That record does not exist in this company.' using errcode = 'no_data_found'; end if;
  if p_field = 'gstin' and public.gstin_problem(p_new, null) is not null then raise exception '%', public.gstin_problem(p_new, null) using errcode = 'check_violation'; end if;
  if exists (select 1 from public.identity_changes where subject_id = p_id and field = p_field and status = 'Pending') then
    raise exception 'A change to this field is already waiting for approval.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.identity_changes (tenant_id, subject, subject_id, field, old_value, new_value, doc_path, requested_by)
  values (v_tenant, p_subject, p_id, p_field, v_old, trim(p_new), p_doc, coalesce(v_me, 'Staff')) returning id into v_id;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (v_tenant, 'identity_change', v_id::text, v_label,
          'Change ' || replace(p_field, '_', ' ') || ' of ' || v_label || ' (document attached)', coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('identityChangeId', v_id, 'field', p_field, 'was', v_old, 'now', trim(p_new)))
  returning id into v_aid;
  update public.identity_changes set approval_id = v_aid where id = v_id;
  return v_id;
end $$;
revoke all on function public.request_identity_change(text, uuid, text, text, text) from public, anon;
grant execute on function public.request_identity_change(text, uuid, text, text, text) to authenticated;

create or replace function public.decide_identity_change(p_id uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare c public.identity_changes%rowtype; v_me text;
begin
  select * into c from public.identity_changes where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if c.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = c.tenant_id and m.is_approver)) then
    raise exception 'Only an Admin or an Approver can decide this.' using errcode = 'insufficient_privilege';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  if lower(coalesce(v_me, '')) = lower(coalesce(c.requested_by, '')) then raise exception 'You raised this request; somebody else has to decide it.' using errcode = 'restrict_violation'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reject.' using errcode = 'restrict_violation'; end if;
  if p_approve then
    perform set_config('app.identity_apply', '1', true);
    if c.subject = 'party' then
      execute format('update public.parties set %I = $1 where id = $2 and tenant_id = $3', c.field) using c.new_value, c.subject_id, c.tenant_id;
    else
      execute format('update public.agents set %I = $1 where id = $2 and tenant_id = $3', c.field) using c.new_value, c.subject_id, c.tenant_id;
    end if;
    perform set_config('app.identity_apply', '', true);
  end if;
  update public.identity_changes set status = case when p_approve then 'Approved' else 'Rejected' end,
         decided_by = coalesce(v_me, 'Admin'), decided_at = now(), reject_reason = case when p_approve then null else p_reason end where id = c.id;
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = coalesce(v_me, 'Admin'), decided_at = now(),
         reject_reason = case when p_approve then null else p_reason end where id = c.approval_id;
end $$;
revoke all on function public.decide_identity_change(uuid, boolean, text) from public, anon;
grant execute on function public.decide_identity_change(uuid, boolean, text) to authenticated;

-- Direct edits of these fields are refused unless an approved change is being applied.
create or replace function public.guard_identity_fields() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare changed boolean := false;
begin
  if current_setting('app.identity_apply', true) = '1' or auth.uid() is null then return new; end if;
  if tg_table_name = 'parties' then
    -- a merge retires the duplicate (merged_into is set): allowed
    if new.merged_into is not null and old.merged_into is null then return new; end if;
    changed := (coalesce(old.legal_name, '') <> '' and new.legal_name is distinct from old.legal_name)
            or (coalesce(old.gstin, '') <> '' and new.gstin is distinct from old.gstin)
            or (coalesce(old.pan, '') <> '' and new.pan is distinct from old.pan);
  else
    changed := (coalesce(old.name, '') <> '' and new.name is distinct from old.name)
            or (coalesce(old.pan, '') <> '' and new.pan is distinct from old.pan)
            or (coalesce(old.bank_name, '') <> '' and new.bank_name is distinct from old.bank_name)
            or (coalesce(old.bank_account, '') <> '' and new.bank_account is distinct from old.bank_account)
            or (coalesce(old.bank_ifsc, '') <> '' and new.bank_ifsc is distinct from old.bank_ifsc)
            or (coalesce(old.bank_swift, '') <> '' and new.bank_swift is distinct from old.bank_swift);
  end if;
  if changed then
    raise exception 'The legal name, GSTIN, PAN and bank details need an uploaded supporting document and an approval. Use "Request a change".' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_identity_fields on public.parties;
create trigger aa_guard_identity_fields before update on public.parties for each row execute function public.guard_identity_fields();
drop trigger if exists aa_guard_identity_fields on public.agents;
create trigger aa_guard_identity_fields before update on public.agents for each row execute function public.guard_identity_fields();
revoke all on function public.guard_identity_fields() from public, anon, authenticated;
