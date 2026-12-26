-- 0233: Siddharth's 7 Dec changes, batch 3 (money) plus the CRO alert from batch 2. RKS only; Kinetic keeps its behaviour.
--  1. Phase 21: unpaid Tax Invoices raise an IMPORTANT (red) bell alert at 10, 15, 20 and 30 days from the INVOICE DATE, then weekly until
--               paid. Admin and Finance see them, and so does the booking's sales owner.
--  2. Phase 9:  CRO alert: an export booking whose CRO validity is within 2 days (or past) while "Empty container picked up" is not ticked.
--               It repeats daily until the step is ticked or the date moves.
--  3. Phase 22: daily exchange rates: at RKS only Finance and Admin enter them, a proof file is required, and a corrected rate keeps the old one
--               in fx_rate_changes. Everyone on the staff can still read the rates and open the proofs (folder <tenant>/fx/).
--  4. Phase 24: Invoice identity (invoice address, LUT, bank, terms): an Admin saves directly (audited as before). Finance can see it and
--               asks for a change; the change is applied only when an Admin approves it.
--  The approvals check constraint is recreated with every type, including master_addition (0232) and invoice_identity (here).
-- Phase 15 (Rebate FROM agent, profit = (sell + rebate) − buy) and Phase 19B (SOA lists the month's bookings) need no schema change:
-- buy and rebate already sit in the Admin-only table ff_rate_costs (0218), and the rebate debit note uses save_invoice.

-- 1 + 2. Bell alerts ------------------------------------------------------------------------------------------------------------------
create or replace function public.rks_alerts()
 returns table(kind text, severity text, title text, body text, link text, ref_key text)
 language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_admin boolean; v_fin boolean; v_ops boolean;
begin
  if v_ten is null or auth.uid() is null or not public.is_rks_tenant(v_ten) then return; end if;
  v_admin := v_role = 'admin'; v_fin := v_role in ('admin','finance'); v_ops := v_role in ('admin','ops','documentation','sales','management');
  return query
  with raw as (
    select 'free_days_ending'::text k, 'amber'::text s, 'Free days ending on ' || d.ref t,
           'Free days end ' || to_char(d.free_ends_on, 'DD Mon YYYY') b, '/freight/' || d.ff_id l, 'fd-' || d.ff_id k2
      from (select distinct on (x.ff_id) x.* from public._detention_rows(v_ten, false) x order by x.ff_id) d
     where v_ops and not exists (select 1 from public.ff_shipments t where t.id = d.ff_id and coalesce(t.is_test, false)) and d.returned_on is null and d.days_left between 0 and 2
    union all
    select 'eta_changed', 'amber', 'ETA changed on ' || f.ref,
           'Was ' || coalesce(to_char((a.old_data ->> 'eta')::timestamptz, 'DD Mon'), '-') || ', now ' || coalesce(to_char((a.new_data ->> 'eta')::timestamptz, 'DD Mon'), '-'), '/freight/' || f.id, 'eta-' || a.id
      from public.audit_log a join public.ff_shipments f on f.id = a.record_id
     where v_ops and a.tenant_id = v_ten and a.table_name = 'ff_shipments' and a.action = 'UPDATE' and a.changed_at > now() - interval '3 days'
       and f.deleted_at is null and not coalesce(f.is_test, false) and (a.old_data ->> 'eta') is distinct from (a.new_data ->> 'eta') and (a.old_data ->> 'eta') is not null
    union all
    select 'lifecycle_stale', 'amber', f.ref || ' has not moved for 7 days', 'Last step ' || coalesce(f.lc_last_step, 'none') || ' on ' || coalesce(to_char(f.lc_last_at, 'DD Mon'), 'a long time ago'), '/freight/' || f.id, 'lc-' || f.id
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false and coalesce(f.on_hold, false) = false
       and coalesce(f.lc_last_at, f.created_at) < now() - interval '7 days' and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
    union all
    -- 7 Dec (Phase 21): age from the invoice date; marks 10/15/20/30, then one per week. The mark is in the key, so each mark is a new alert.
    select 'invoice_unpaid', 'red',
           coalesce(i.erp_ref, i.invoice_no) || ' unpaid for ' || (current_date - i.invoice_date) || ' days',
           coalesce(i.party_name, '') || ' · ' || i.currency || ' ' || public._invoice_balance(i.id)::text || ' · invoiced ' || to_char(i.invoice_date, 'DD Mon YYYY'),
           case when i.ff_shipment_id is not null then '/freight/' || i.ff_shipment_id || '?tab=invoicing' else '/accounts' end,
           'inv-' || i.id || '-' || (case when current_date - i.invoice_date >= 30 then '30w' || ((current_date - i.invoice_date - 30) / 7)
                                           when current_date - i.invoice_date >= 20 then '20'
                                           when current_date - i.invoice_date >= 15 then '15' else '10' end)
      from public.invoices i
     where i.tenant_id = v_ten and i.deleted_at is null and i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') <> 'Cancelled'
       and i.invoice_date is not null and current_date - i.invoice_date >= 10 and not coalesce(i.is_test, false)
       and public._invoice_balance(i.id) > 0.005
       and (v_fin or exists (select 1 from public.ff_shipments f where f.id = i.ff_shipment_id and f.sales_owner_id = auth.uid()))
    union all
    -- 7 Dec (Phase 9): CRO about to expire (or expired) and the empty container is not picked up yet. Export only. Repeats daily.
    select 'cro_expiring', case when f.cro_valid_till < current_date then 'red' else 'amber' end,
           'CRO ' || case when f.cro_valid_till < current_date then 'expired' else 'expires ' || to_char(f.cro_valid_till, 'DD Mon') end || ' on ' || f.ref,
           'Empty container not picked up yet', '/freight/' || f.id, 'cro-' || f.id || '-' || current_date
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false
       and f.booking_type = 'Export' and f.cro_valid_till is not null and f.cro_valid_till <= current_date + 2
       and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
       and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = f.id and t.step_name ilike 'Empty container picked up%' and t.unticked_at is null)
    union all
    select 'approval_waiting', case when current_date - a.requested_at::date >= 3 then 'red' else 'amber' end, 'Approval waiting: ' || coalesce(a.summary, a.entity_type),
           'Asked by ' || a.requested_by || ', waiting ' || (current_date - a.requested_at::date) || ' day(s)', '/approvals', 'ap-' || a.id || '-' || current_date
      from public.approvals a
     where public.is_approver() and a.tenant_id = v_ten and a.status = 'Pending' and coalesce(a.requested_by_user, '00000000-0000-0000-0000-000000000000'::uuid) <> auth.uid()
    union all
    select 'document_missing', 'amber', 'MSDS missing on ' || f.ref, 'Hazardous cargo cannot move to the next step without it', '/freight/' || f.id, 'doc-' || f.id
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false and coalesce(f.hazmat_status, '') not in ('', 'None', 'Not hazardous', 'No') and f.msds_path is null
    union all
    select 'zoho_failed', 'red', 'Zoho push failed for ' || coalesce(i.erp_ref, i.invoice_no), coalesce(i.zoho_exception_reason, 'Tried ' || i.zoho_push_attempts || ' time(s)'), '/accounts', 'zoho-' || i.id
      from public.invoices i
     where v_fin and i.tenant_id = v_ten and i.deleted_at is null and coalesce(i.zoho_push_attempts, 0) > 0 and i.zoho_pushed_at is null and i.zoho_invoice_id is null and coalesce(i.zoho_exception_reason, '') = ''
    union all
    select 'quote_expiring', 'amber', 'Quote ' || q.quote_no || ' expires ' || to_char(q.valid_until, 'DD Mon'), coalesce(q.customer_name, ''), '/freight/quotations', 'q-' || q.id
      from public.quotations q
     where v_ops and q.tenant_id = v_ten and q.valid_until between current_date and current_date + 3 and coalesce(q.status, '') in ('Draft', 'Sent', 'Open')
  )
  select r.k, r.s, r.t, r.b, r.l, r.k2 from raw r
   where v_admin and public.notify_critical(r.k)
      or not exists (select 1 from public.notification_prefs p where p.tenant_id = v_ten and p.user_id = auth.uid() and p.type = r.k and p.enabled = false);
end $function$;

-- 3. Exchange rates with proof ---------------------------------------------------------------------------------------------------------
alter table public.fx_rates
  add column if not exists proof_path text,
  add column if not exists proof_name text,
  add column if not exists entered_by_user uuid references auth.users(id) on delete set null;

create table if not exists public.fx_rate_changes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  rate_date date not null,
  currency text not null,
  old_rate numeric,
  old_proof_path text,
  old_proof_name text,
  old_entered_by text,
  new_rate numeric,
  changed_by text,
  changed_at timestamptz not null default now()
);
alter table public.fx_rate_changes enable row level security;
grant select on public.fx_rate_changes to authenticated;
drop policy if exists "staff read fx rate changes" on public.fx_rate_changes;
create policy "staff read fx rate changes" on public.fx_rate_changes for select using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));

-- Who writes: Admin and Finance at RKS; Kinetic keeps Admin, Finance and Operations.
drop policy if exists "finance writes fx rates" on public.fx_rates;
create policy "finance writes fx rates" on public.fx_rates for all
  using (tenant_id = (select public.auth_tenant_id()) and ((select public.auth_role()) in ('admin', 'finance') or ((select public.auth_role()) = 'ops' and not public.is_rks_tenant(tenant_id))))
  with check (tenant_id = (select public.auth_tenant_id()) and ((select public.auth_role()) in ('admin', 'finance') or ((select public.auth_role()) = 'ops' and not public.is_rks_tenant(tenant_id))));

create or replace function public.guard_fx_rate() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_me text;
begin
  if not public.is_rks_tenant(new.tenant_id) or auth.uid() is null then return new; end if;
  if coalesce(trim(new.proof_path), '') = '' then
    raise exception 'Attach the proof of the rate (a PDF or an image of the RBI or bank rate).' using errcode = 'check_violation';
  end if;
  if new.rate_inr is null or new.rate_inr <= 0 then raise exception 'The rate must be above 0.' using errcode = 'check_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  new.entered_by := coalesce(v_me, new.entered_by);
  new.entered_by_user := auth.uid();
  if tg_op = 'UPDATE' and (old.rate_inr is distinct from new.rate_inr or old.proof_path is distinct from new.proof_path) then
    insert into public.fx_rate_changes (tenant_id, rate_date, currency, old_rate, old_proof_path, old_proof_name, old_entered_by, new_rate, changed_by)
    values (old.tenant_id, old.rate_date, old.currency, old.rate_inr, old.proof_path, old.proof_name, old.entered_by, new.rate_inr, v_me);
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_fx_rate on public.fx_rates;
create trigger aa_guard_fx_rate before insert or update on public.fx_rates for each row execute function public.guard_fx_rate();

-- Proof files live in ff-doc-files/<tenant>/fx/. Admin and Finance upload; staff read them.
drop policy if exists "fx proof insert" on storage.objects;
create policy "fx proof insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'fx'
              and public.auth_role() in ('admin', 'finance'));
-- The Documents-tab gate (RESTRICTIVE) must let the fx folder through, as it does agents and soa.
drop policy if exists "rks tab documents files" on storage.objects;
create policy "rks tab documents files" on storage.objects as restrictive for select to public
  using ((bucket_id <> 'ff-doc-files') or ((storage.foldername(name))[2] = any (array['agents', 'soa', 'fx'])) or (not public.is_rks_tenant(public.auth_tenant_id())) or (select public.has_tab('documents')));

-- 4. Invoice identity: Finance asks, an Admin approves -----------------------------------------------------------------------------------
alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array['bl_edit', 'invoice', 'repair_estimate', 'booking_request',
  'credit_note', 'credit_hold', 'blacklist', 'agent_gate', 'leave_request', 'booking_field_edit', 'ff_field_edit', 'party_document', 'booking_costing', 'portal_account',
  'bl_draft_inputs', 'bl_draft_to_real', 'hs_code_addition', 'document_request', 'amendment_request', 'master_change', 'mark_as_paid', 'document_fee_change',
  'quotation_margin', 'vendor_bill_variance', 'discount', 'invoice_release', 'identity_change', 'hazardous_cargo', 'booking_delete', 'booking_resume', 'booking_reuse',
  'agent_charges', 'soa_reopen', 'soa_no_carry', 'invoice_note', 'detention_waiver_early', 'do_release', 'booking_change', 'master_addition', 'invoice_identity']));

create or replace function public.request_invoice_identity_change(p_changes jsonb, p_reason text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); cs public.company_settings%rowtype; v_new jsonb := '{}'::jsonb; v_old jsonb := '{}'::jsonb; k text; v_me text; v_id uuid;
begin
  if auth.uid() is null or v_ten is null or not public.is_rks_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if public.auth_role() not in ('finance', 'admin') then raise exception 'Only Finance can ask to change the invoice identity.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  select * into cs from public.company_settings where tenant_id = v_ten;
  if not found then raise exception 'This company has no settings yet.' using errcode = 'no_data_found'; end if;
  for k in select jsonb_object_keys(coalesce(p_changes, '{}'::jsonb)) loop
    if k not in ('invoice_address', 'lut_number', 'bank_name', 'bank_account', 'bank_ifsc', 'invoice_terms') then
      raise exception 'The field % is not part of the invoice identity.', k using errcode = 'restrict_violation';
    end if;
    if (to_jsonb(cs) -> k) is distinct from (p_changes -> k) then
      v_new := v_new || jsonb_build_object(k, p_changes -> k);
      v_old := v_old || jsonb_build_object(k, to_jsonb(cs) -> k);
    end if;
  end loop;
  if v_new = '{}'::jsonb then raise exception 'Nothing changed.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (v_ten, 'invoice_identity', cs.id::text, 'Invoice identity', 'Change the invoice identity: ' || (select string_agg(replace(x, '_', ' '), ', ') from jsonb_object_keys(v_new) x) || ' (' || p_reason || ')',
          coalesce(v_me, 'Staff'), auth.uid(), 'Pending', jsonb_build_object('old', v_old, 'new', v_new, 'reason', p_reason))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.request_invoice_identity_change(jsonb, text) from public, anon;
grant execute on function public.request_invoice_identity_change(jsonb, text) to authenticated;

create or replace function public.decide_invoice_identity(p_approval uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_me text; n jsonb;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'invoice_identity';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can decide this.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then raise exception 'A rejection needs a reason.' using errcode = 'restrict_violation'; end if;
    update public.approvals set status = 'Rejected', reject_reason = p_reason, decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
    return;
  end if;
  n := a.payload -> 'new';
  update public.company_settings c set
    invoice_address = case when n ? 'invoice_address' then n ->> 'invoice_address' else c.invoice_address end,
    lut_number     = case when n ? 'lut_number' then n ->> 'lut_number' else c.lut_number end,
    bank_name      = case when n ? 'bank_name' then n ->> 'bank_name' else c.bank_name end,
    bank_account   = case when n ? 'bank_account' then n ->> 'bank_account' else c.bank_account end,
    bank_ifsc      = case when n ? 'bank_ifsc' then n ->> 'bank_ifsc' else c.bank_ifsc end,
    invoice_terms  = case when n ? 'invoice_terms' then array(select jsonb_array_elements_text(n -> 'invoice_terms')) else c.invoice_terms end
   where c.tenant_id = a.tenant_id;
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $$;
revoke all on function public.decide_invoice_identity(uuid, boolean, text) from public, anon;
grant execute on function public.decide_invoice_identity(uuid, boolean, text) to authenticated;

create or replace function public.approval_matrix() returns table (entity_type text, label text, second_admin boolean)
language sql stable security definer set search_path to 'public' as $$
  select * from (values
    ('invoice_note','Credit and debit notes',false),
    ('booking_change','Change of a key booking field',false),
    ('booking_resume','Resume a held booking',false),
    ('booking_reuse','Reuse a held booking',false),
    ('vendor_bill_variance','Vendor bills (purchase invoices)',false),
    ('invoice_release','Release before payment',false),
    ('master_change','New master record',false),
    ('master_addition','Master entry added from a booking (already in use)',false),
    ('invoice_identity','Invoice identity (address, LUT, bank, terms)',false),
    ('portal_account','Portal logins',false),
    ('hazardous_cargo','Hazardous booking',false),
    ('booking_field_edit','Edit a locked document field (new version)',false),
    ('credit_note','Invoice change',false),
    ('mark_as_paid','Payments',false),
    ('detention_waiver_early','Early release of a detention waiver',false),
    ('agent_charges','Change to agreed charges',true),
    ('soa_reopen','Reopen a Completed SOA',true),
    ('soa_no_carry','Do not carry forward an SOA balance',true)
  ) v(entity_type, label, second_admin) where public.auth_tenant_id() is not null
$$;
