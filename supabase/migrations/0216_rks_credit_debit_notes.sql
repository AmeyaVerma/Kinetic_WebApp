-- 0216: F2 credit and debit notes (brief RKS_F2_CREDIT_DEBIT_NOTES). NOT APPLIED: waits for Ameya's yes.
-- Builds on what C8 already has (CN/DN numbers, raised against one Tax Invoice by Admin or Finance in save_invoice). Adds:
--   1. a required reason (list + note) printed on the note;
--   2. Admin approval before a note is issued: every Credit Note, and a Debit Note raised by anyone but an Admin (an Admin approves their own);
--   3. a credit note can never exceed its invoice total less the credit notes already issued against it (enforced when the note is issued/locked);
--   4. the RKS company record gets its CIN if it is empty.
-- Currency and tax already follow the invoice (save_invoice, 0211 + 0215), so nothing is added for them here.

alter table public.invoices
  add column if not exists note_reason text,
  add column if not exists note_reason_note text,
  add column if not exists note_requested_by uuid,
  add column if not exists note_approved_by uuid,
  add column if not exists note_approved_at timestamptz;

-- the reason is set on a draft note (Admin or Finance only)
create or replace function public.set_note_reason(p_id uuid, p_reason text, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare i record;
begin
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Admin and Finance can raise credit and debit notes.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and doc_kind in ('Credit Note', 'Debit Note');
  if not found then raise exception 'That note was not found.'; end if;
  if i.locked_at is not null then raise exception 'An issued note is never edited. Fix a mistake with the opposite note.' using errcode = 'restrict_violation'; end if;
  if p_reason not in ('Rate correction', 'Waived charge', 'Wrong quantity', 'Detention', 'Port shifting', 'Extra charge', 'Other') then raise exception 'Choose a reason from the list.'; end if;
  update public.invoices set note_reason = p_reason, note_reason_note = nullif(trim(coalesce(p_note, '')), '') where id = p_id;
end $$;

-- Finance asks an Admin to approve; the Admins are told
create or replace function public.request_note_approval(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare i record;
begin
  select * into i from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and doc_kind in ('Credit Note', 'Debit Note');
  if not found or i.locked_at is not null then raise exception 'That note cannot be sent for approval.'; end if;
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Admin and Finance can raise notes.' using errcode = 'insufficient_privilege'; end if;
  update public.invoices set note_requested_by = auth.uid() where id = p_id;
  perform public.notify_admins(i.tenant_id, 'approval_waiting', 'Approval waiting', i.doc_kind || ' ' || coalesce(i.erp_ref, i.invoice_no, '') || ' for ' || coalesce(i.party_name, 'a customer'), '/accounts');
end $$;

-- Admin approves (may approve their own)
create or replace function public.approve_note(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can approve a note.' using errcode = 'insufficient_privilege'; end if;
  update public.invoices set note_approved_by = auth.uid(), note_approved_at = now()
   where id = p_id and tenant_id = public.auth_tenant_id() and doc_kind in ('Credit Note', 'Debit Note') and locked_at is null;
  if not found then raise exception 'That note cannot be approved.'; end if;
end $$;

-- the gate: reason, approval and the credit cap, at the moment the note is issued (locked)
create or replace function public.guard_note_issue() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare avail numeric;
begin
  if auth.uid() is null or new.doc_kind not in ('Credit Note', 'Debit Note') then return new; end if;
  if not (old.locked_at is null and new.locked_at is not null) then return new; end if;
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if coalesce(trim(new.note_reason), '') = '' then raise exception 'A % needs a reason.', lower(new.doc_kind) using errcode = 'restrict_violation'; end if;
  if public.auth_role() = 'admin' and new.note_approved_at is null then new.note_approved_by := auth.uid(); new.note_approved_at := now(); end if;
  if new.note_approved_at is null and (new.doc_kind = 'Credit Note' or public.auth_role() <> 'admin') then
    raise exception 'This % needs Admin approval before it is issued.', lower(new.doc_kind) using errcode = 'restrict_violation';
  end if;
  if new.doc_kind = 'Credit Note' and new.against_invoice_id is not null then
    select a.grand_total - coalesce((select sum(c.grand_total) from public.invoices c
                                      where c.against_invoice_id = a.id and c.doc_kind = 'Credit Note' and c.id <> new.id and c.locked_at is not null
                                        and c.deleted_at is null and coalesce(c.status, '') <> 'Cancelled'), 0)
      into avail from public.invoices a where a.id = new.against_invoice_id;
    if new.grand_total > coalesce(avail, 0) + 0.005 then
      raise exception 'A credit note cannot be more than what is left on the invoice (%).', round(coalesce(avail, 0), 2) using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_note_issue on public.invoices;
create trigger aa_guard_note_issue before update on public.invoices for each row execute function public.guard_note_issue();

revoke all on function public.set_note_reason(uuid, text, text), public.request_note_approval(uuid), public.approve_note(uuid) from public, anon;
grant execute on function public.set_note_reason(uuid, text, text), public.request_note_approval(uuid), public.approve_note(uuid) to authenticated;

-- RKS CIN on the company record, only where a CIN column exists and is empty
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'company_settings' and column_name = 'cin')
     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'company_settings' and column_name = 'tenant_id') then
    update public.company_settings cs set cin = 'U52292MH2025PTC451016'
     where coalesce(cs.cin, '') = '' and exists (select 1 from public.tenants t where t.id = cs.tenant_id and t.name ilike 'rks%');
  end if;
end $$;
