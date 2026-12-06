-- 0228: fix/rks-u-perf. NOT APPLIED: waits for Ameya's yes.
-- TEST found: an INR 52,500 credit note against a 20,160 invoice saved as a draft, went for approval and was approved.
-- Only issuing was refused (0216 guard_note_issue). Now the cap is checked at SAVE, at REQUEST-APPROVAL and at APPROVE, as well as at issue.
-- The cap is the invoice total less the credit notes already issued against it (the same figure as the issue check).
-- Message: "Credit note is more than the invoice balance (₹X left)".
-- A booking on hold already refuses a new invoice at the server (0217 aa_guard_held_invoice); the app now disables "+ Add" with an "On hold" tooltip.

create or replace function public._cn_left(p_against uuid, p_exclude uuid) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select a.grand_total - coalesce((select sum(c.grand_total) from public.invoices c
                                    where c.against_invoice_id = a.id and c.doc_kind = 'Credit Note' and c.id <> coalesce(p_exclude, '00000000-0000-0000-0000-000000000000'::uuid)
                                      and c.locked_at is not null and c.deleted_at is null and coalesce(c.status, '') <> 'Cancelled'), 0)
    from public.invoices a where a.id = p_against
$$;
revoke all on function public._cn_left(uuid, uuid) from public, anon, authenticated;

create or replace function public._cn_assert(p_note uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare n public.invoices%rowtype; v_left numeric;
begin
  select * into n from public.invoices where id = p_note;
  if not found or n.doc_kind <> 'Credit Note' or n.against_invoice_id is null or not public.is_rks_tenant(n.tenant_id) then return; end if;
  v_left := coalesce(public._cn_left(n.against_invoice_id, n.id), 0);
  if coalesce(n.grand_total, 0) > v_left + 0.005 then
    raise exception 'Credit note is more than the invoice balance (% left)', (case when n.currency = 'INR' then '₹' else n.currency || ' ' end) || to_char(greatest(v_left, 0), 'FM999G999G990D00') using errcode = 'restrict_violation';
  end if;
end $$;
revoke all on function public._cn_assert(uuid) from public, anon, authenticated;

-- at save: the header total is written by save_invoice, so the check runs whenever the total or the linked invoice changes
create or replace function public.guard_cn_cap() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_left numeric;
begin
  if auth.uid() is null or new.doc_kind <> 'Credit Note' or new.against_invoice_id is null or new.deleted_at is not null then return new; end if;
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  v_left := coalesce(public._cn_left(new.against_invoice_id, new.id), 0);
  if coalesce(new.grand_total, 0) > v_left + 0.005 then
    raise exception 'Credit note is more than the invoice balance (% left)', (case when new.currency = 'INR' then '₹' else new.currency || ' ' end) || to_char(greatest(v_left, 0), 'FM999G999G990D00') using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_cn_cap on public.invoices;
create trigger aa_guard_cn_cap before insert or update of grand_total, against_invoice_id, doc_kind on public.invoices for each row execute function public.guard_cn_cap();

-- at request-approval (both versions: the editor calls the one-argument form, the Approvals path the two-argument form)
create or replace function public.request_note_approval(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare i record;
begin
  select * into i from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and doc_kind in ('Credit Note', 'Debit Note');
  if not found or i.locked_at is not null then raise exception 'That note cannot be sent for approval.'; end if;
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Admin and Finance can raise notes.' using errcode = 'insufficient_privilege'; end if;
  perform public._cn_assert(p_id);
  update public.invoices set note_requested_by = auth.uid() where id = p_id;
  perform public.notify_admins(i.tenant_id, 'approval_waiting', 'Approval waiting', i.doc_kind || ' ' || coalesce(i.erp_ref, i.invoice_no, '') || ' for ' || coalesce(i.party_name, 'a customer'), '/accounts');
end $$;

create or replace function public.request_note_approval(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare inv public.invoices%rowtype;
begin
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can raise a debit or credit note.' using errcode = 'insufficient_privilege'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and doc_kind in ('Credit Note', 'Debit Note');
  if not found then raise exception 'That note does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null then raise exception 'This note is already created.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if inv.against_invoice_id is null then raise exception 'Link the original Tax Invoice first.' using errcode = 'restrict_violation'; end if;
  perform public._cn_assert(p_id);
  if exists (select 1 from public.approvals a where a.entity_type = 'invoice_note' and a.entity_id = p_id::text and a.status = 'Pending') then
    raise exception 'An approval request for this note is already waiting.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (inv.tenant_id, 'invoice_note', p_id::text, inv.erp_ref, inv.doc_kind || ' ' || coalesce(inv.erp_ref, '') || ' for ' || coalesce(inv.party_name, '') || ', ' || inv.currency || ' ' || coalesce(inv.grand_total, 0)::text || ': ' || trim(p_reason),
          coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('reason', trim(p_reason), 'against', inv.against_invoice_id, 'amount', inv.grand_total, 'currency', inv.currency));
end $$;

-- at approve: the figure is checked again, because other credit notes may have been issued since the request
create or replace function public.approve_note(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can approve a note.' using errcode = 'insufficient_privilege'; end if;
  perform public._cn_assert(p_id);
  update public.invoices set note_approved_by = auth.uid(), note_approved_at = now()
   where id = p_id and tenant_id = public.auth_tenant_id() and doc_kind in ('Credit Note', 'Debit Note') and locked_at is null;
  if not found then raise exception 'That note cannot be approved.'; end if;
end $$;

revoke all on function public.request_note_approval(uuid), public.request_note_approval(uuid, text), public.approve_note(uuid) from public, anon;
grant execute on function public.request_note_approval(uuid), public.request_note_approval(uuid, text), public.approve_note(uuid) to authenticated;
