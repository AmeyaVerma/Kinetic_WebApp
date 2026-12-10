-- 0531: a party's details can be saved (RKS rules: RKS and Kinetic; Fedrex is not touched).
-- Cause: the party page was read-only for everyone but Admin, and the database guard on legal name / GSTIN / PAN refused even Admin
-- once a value existed. Now:
--   * an empty tax or name field saves directly (already true in the database; the page now lets staff with the Parties tick type it);
--   * IEC joins GSTIN, PAN and legal name as a field whose EXISTING value changes only through "Request a change" (with a document);
--   * someone holding the new tick "Change a filled name, GSTIN, PAN or IEC directly" (Admin always) skips the request.
-- request_identity_change also accepts the IEC for a party (RKS rules only).
begin;

insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('master.identity.change.use', 'rks', 'Customers / Parties', 'Change a filled-in name, GSTIN, PAN, IEC or bank detail directly, without a request: do', 'use', 'master.parties.view', 2081)
on conflict (key) do nothing;

create or replace function public.guard_identity_fields()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare changed boolean := false; v_rules boolean := public.ff_rules_tenant(new.tenant_id);
begin
  if current_setting('app.identity_apply', true) = '1' or auth.uid() is null then return new; end if;
  if v_rules and public.acc_gate('master.identity.change.use', false) then return new; end if;
  if tg_table_name = 'parties' then
    if new.merged_into is not null and old.merged_into is null then return new; end if;
    changed := (coalesce(old.legal_name, '') <> '' and new.legal_name is distinct from old.legal_name)
            or (coalesce(old.gstin, '') <> '' and new.gstin is distinct from old.gstin)
            or (coalesce(old.pan, '') <> '' and new.pan is distinct from old.pan)
            or (v_rules and coalesce(old.iec, '') <> '' and new.iec is distinct from old.iec);
  else
    changed := (coalesce(old.name, '') <> '' and new.name is distinct from old.name)
            or (coalesce(old.pan, '') <> '' and new.pan is distinct from old.pan)
            or (coalesce(old.bank_name, '') <> '' and new.bank_name is distinct from old.bank_name)
            or (coalesce(old.bank_account, '') <> '' and new.bank_account is distinct from old.bank_account)
            or (coalesce(old.bank_ifsc, '') <> '' and new.bank_ifsc is distinct from old.bank_ifsc)
            or (coalesce(old.bank_swift, '') <> '' and new.bank_swift is distinct from old.bank_swift);
  end if;
  if changed then
    raise exception 'The legal name, GSTIN, PAN, IEC and bank details already filled in need an uploaded supporting document and an approval. Use "Request a change".' using errcode = 'restrict_violation';
  end if;
  return new;
end $function$;

create or replace function public.request_identity_change(p_subject text, p_id uuid, p_field text, p_new text, p_doc text)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_old text; v_id uuid; v_aid uuid; v_me text; v_label text; v_tenant uuid := public.auth_tenant_id();
begin
  if not public.acc_gate_any(array['master.parties.identity_change_request.use','cust.profile.use','agents.profile.use'], public.can_write_masters()) then raise exception 'You cannot request this change.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_doc), '') = '' then raise exception 'Upload the supporting document first (for example the registration certificate or a bank letter).' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_new), '') = '' then raise exception 'Enter the new value.' using errcode = 'restrict_violation'; end if;
  if p_subject = 'party' then
    if p_field not in ('legal_name', 'gstin', 'pan') and not (p_field = 'iec' and public.ff_rules_tenant(v_tenant)) then raise exception '% cannot be changed this way.', p_field using errcode = 'restrict_violation'; end if;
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
end $function$;

commit;
