-- 2660 — RKS: three-step invoice approval before an invoice is final (Siddharth, 22 Dec 2026).
-- His words: "Invoice will be now made by sudarshan sent, sent for approval to seema ma'am, then me, then capt rohit. only then will it be
-- finalised", "he should get a request which should open the invoice pdf when he clicks, then presses on approve/reject and has the option
-- to put a comment too".
--
-- What it does (RKS only; Kinetic and Fedrex have no row in rks_invoice_approval_rules, so nothing here acts on them):
--  1. rks_invoice_approval_rules: who approves first, second and third, and which documents need it (a switch per document type).
--  2. rks_invoice_approvals + rks_invoice_approval_steps: each time an invoice is sent, and who approved or rejected it, when, with the comment.
--     Nobody writes to them directly; only the functions below do.
--  3. A guard on invoices: a Tax Invoice, Credit Note or Debit Note cannot be made final, an invoice cannot go on the portal and nothing can go
--     to Zoho before the third approval, whichever screen or function asks for it.
--  4. An approval belongs to the exact figures that were approved (a fingerprint of the invoice and its lines). Any change after sending
--     cancels it and the invoice starts again from the first approver.
-- Invoices that are already final are not touched.

create table if not exists public.rks_invoice_approval_rules (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  first_user uuid not null references public.profiles(id),
  second_user uuid not null references public.profiles(id),
  third_user uuid not null references public.profiles(id),
  on_proforma boolean not null default true,
  on_tax_invoice boolean not null default true,
  on_credit_note boolean not null default true,
  on_debit_note boolean not null default true,
  -- a Tax Invoice made from an approved proforma with exactly the same figures needs no second round
  proforma_covers_tax boolean not null default true,
  -- proformas made before this moment may still be sent out as they are; their Tax Invoice needs the approvals
  starts_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rks_invoice_approval_three_people check (first_user <> second_user and second_user <> third_user and first_user <> third_user)
);

create table if not exists public.rks_invoice_approvals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  doc_kind text not null check (doc_kind in ('Proforma', 'Tax Invoice', 'Credit Note', 'Debit Note')),
  status text not null default 'Waiting' check (status in ('Waiting', 'Approved', 'Rejected', 'Changed', 'Withdrawn')),
  step smallint not null default 1 check (step between 1 and 3),
  fingerprint text not null,
  sent_ref text,
  sent_by uuid,
  sent_by_name text,
  sent_note text,
  sent_at timestamptz not null default now(),
  closed_at timestamptz,
  finalised_at timestamptz,
  final_error text
);
create unique index if not exists rks_invoice_approvals_one_waiting on public.rks_invoice_approvals (invoice_id) where status = 'Waiting';
create index if not exists rks_invoice_approvals_invoice on public.rks_invoice_approvals (invoice_id, sent_at desc);
create index if not exists rks_invoice_approvals_tenant on public.rks_invoice_approvals (tenant_id, status, sent_at desc);

create table if not exists public.rks_invoice_approval_steps (
  id uuid primary key default gen_random_uuid(),
  approval_id uuid not null references public.rks_invoice_approvals(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  step smallint not null check (step between 1 and 3),
  decision text not null check (decision in ('Approved', 'Rejected')),
  comment text,
  decided_by uuid not null,
  decided_by_name text not null,
  decided_at timestamptz not null default now(),
  unique (approval_id, step)
);

alter table public.rks_invoice_approval_rules enable row level security;
alter table public.rks_invoice_approvals enable row level security;
alter table public.rks_invoice_approval_steps enable row level security;
revoke all on public.rks_invoice_approval_rules, public.rks_invoice_approvals, public.rks_invoice_approval_steps from anon, authenticated;
-- no policies and no grants: the screens read and write only through the functions below

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- helpers (not callable from the app)

create or replace function public._rks_appr_rules(p_tenant uuid) returns public.rks_invoice_approval_rules
language sql stable security definer set search_path to 'public' as $$
  select r.* from public.rks_invoice_approval_rules r where r.tenant_id = p_tenant and public.is_rks_tenant(p_tenant) $$;

create or replace function public._rks_appr_on(p_tenant uuid, p_kind text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select case p_kind when 'Proforma' then r.on_proforma when 'Tax Invoice' then r.on_tax_invoice
                                      when 'Credit Note' then r.on_credit_note when 'Debit Note' then r.on_debit_note else false end
                     from public._rks_appr_rules(p_tenant) r), false) $$;

/* Everything the customer is billed on: party, dates, currency, totals, terms and every line. Not the document number or its title. */
create or replace function public._rks_appr_fingerprint(p_invoice uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select md5(jsonb_build_object(
    'h', jsonb_build_array(i.type, i.booking_id, i.ff_shipment_id, i.party_id, i.party_name, i.party_address, i.party_gstin, i.party_state, i.party_state_code,
                           i.invoice_date, i.due_date, i.currency, i.fx_rate, i.place_of_supply, i.place_of_supply_code, i.tax_treatment, i.lut_number,
                           i.subtotal, i.tax_total, i.round_off, i.grand_total, i.total_inr, i.against_invoice_id, i.notes, i.remarks, i.terms),
    'l', coalesce((select jsonb_agg(jsonb_build_array(l.line_no, l.particulars, l.narration, l.sac_code, l.qty, l.uom, l.rate, l.currency, l.ex_rate,
                                                      l.discount, l.gst_rate, l.taxable_amount, l.igst_amount, l.cgst_amount, l.sgst_amount, l.line_total)
                                    order by l.line_no, l.id)
                     from public.invoice_lines l where l.invoice_id = i.id), '[]'::jsonb))::text)
    from public.invoices i where i.id = p_invoice $$;

/* True when all three have approved exactly what the invoice says now, as this kind of document. */
create or replace function public._rks_appr_ok(p_invoice uuid, p_kind text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.rks_invoice_approvals a
     cross join lateral public._rks_appr_rules(a.tenant_id) r
     where a.invoice_id = p_invoice and a.status = 'Approved'
       and (a.doc_kind = p_kind or (p_kind = 'Tax Invoice' and a.doc_kind = 'Proforma' and r.proforma_covers_tax))
       and (select count(*) from public.rks_invoice_approval_steps s where s.approval_id = a.id and s.decision = 'Approved') = 3
       and a.fingerprint = public._rks_appr_fingerprint(p_invoice)) $$;

create or replace function public._rks_appr_user(p_tenant uuid, p_step int) returns uuid
language sql stable security definer set search_path to 'public' as $$
  select case p_step when 1 then r.first_user when 2 then r.second_user when 3 then r.third_user end from public._rks_appr_rules(p_tenant) r $$;

create or replace function public._rks_appr_name(p_user uuid) returns text
language sql stable security definer set search_path to 'public' as $$ select coalesce((select p.name from public.profiles p where p.id = p_user), 'the approver') $$;

/* May this person open the approvals: one of the three, or anyone who may read invoices (Sudarshan, Admins). */
create or replace function public._rks_appr_may_see(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and p_tenant = public.auth_tenant_id() and coalesce(public.auth_role(), '') not in ('customer', 'agent')
     and (exists (select 1 from public._rks_appr_rules(p_tenant) r where auth.uid() in (r.first_user, r.second_user, r.third_user)) or public.can_read_invoices()) $$;

/* Tells the approver whose turn it is. No amounts: the text also goes to the phone. */
create or replace function public._rks_appr_tell_next(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.rks_invoice_approvals%rowtype; i public.invoices%rowtype; v_done text;
begin
  select * into a from public.rks_invoice_approvals where id = p_approval;
  select * into i from public.invoices where id = a.invoice_id;
  select string_agg(split_part(s.decided_by_name, ' ', 1), ' and ' order by s.step) into v_done from public.rks_invoice_approval_steps s where s.approval_id = a.id and s.decision = 'Approved';
  perform public.notify_user(a.tenant_id, public._rks_appr_user(a.tenant_id, a.step), 'invoice_approval',
    a.doc_kind || ' ' || coalesce(a.sent_ref, '') || ' needs your approval',
    coalesce(i.party_name, 'Customer') || ' · made by ' || coalesce(a.sent_by_name, 'Accounts') || case when v_done is null then '' else ' · approved by ' || v_done end,
    '/invoice-approvals?open=' || a.id);
end $$;

/* The "needs your approval" notice is done with once it is decided, changed or taken back, so the bell's number goes down by itself. */
create or replace function public._rks_appr_clear(p_approval uuid) returns void
language sql security definer set search_path to 'public' as $$
  update public.notifications set read_at = now() where type = 'invoice_approval' and link = '/invoice-approvals?open=' || p_approval and read_at is null $$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- the block: no route makes an unapproved invoice final, or puts it on the portal or in Zoho

create or replace function public.guard_rks_invoice_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r public.rks_invoice_approval_rules%rowtype; v_dry boolean := coalesce(current_setting('app.rks_appr_dry', true), '') = '1';
begin
  if new.type is distinct from 'AR' then return new; end if;
  select * into r from public._rks_appr_rules(new.tenant_id);
  if r.tenant_id is null then return new; end if;

  if tg_op = 'INSERT' then
    -- auth.uid() is null: invoices already issued in Zoho, brought in by the server
    if auth.uid() is null then return new; end if;
    if public._rks_appr_on(new.tenant_id, new.doc_kind) and new.doc_kind <> 'Proforma' and (new.locked_at is not null or not coalesce(new.made_in_erp, false)) then
      raise exception 'Raise this invoice from the Invoicing tab. It is final only after all three approvals.' using errcode = 'restrict_violation';
    end if;
    if coalesce(new.published_to_portal, false) and public._rks_appr_on(new.tenant_id, new.doc_kind) then
      raise exception 'This invoice goes on the portal only after all three approvals.' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  -- a different company or side can never be used to slip past the check
  if old.locked_at is null and (new.locked_at is not null or (old.doc_kind = 'Proforma' and new.doc_kind is distinct from 'Proforma')) and not v_dry then
    if public._rks_appr_on(new.tenant_id, new.doc_kind) and not public._rks_appr_ok(new.id, new.doc_kind) then
      raise exception 'This % is not approved yet. It is final only after %, % and % approve it, in that order.', lower(new.doc_kind),
        public._rks_appr_name(r.first_user), public._rks_appr_name(r.second_user), public._rks_appr_name(r.third_user) using errcode = 'restrict_violation';
    end if;
  end if;

  if coalesce(new.published_to_portal, false) and not coalesce(old.published_to_portal, false) and new.locked_at is null
     and public._rks_appr_on(new.tenant_id, new.doc_kind)
     and not (new.doc_kind = 'Proforma' and new.created_at < r.starts_at)
     and not public._rks_appr_ok(new.id, new.doc_kind) then
    raise exception 'This % goes on the portal only after all three approvals.', lower(new.doc_kind) using errcode = 'restrict_violation';
  end if;

  if new.locked_at is null and coalesce(new.made_in_erp, false) and public._rks_appr_on(new.tenant_id, case when new.doc_kind = 'Proforma' then 'Tax Invoice' else new.doc_kind end)
     and ((new.zoho_invoice_id is not null and old.zoho_invoice_id is null) or (new.zoho_exception_at is not null and old.zoho_exception_at is null)) then
    raise exception 'This invoice goes to Zoho only after all three approvals.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists zz_guard_rks_invoice_approval on public.invoices;
create trigger zz_guard_rks_invoice_approval before insert or update on public.invoices for each row execute function public.guard_rks_invoice_approval();

/* A change after sending cancels the approval; a deleted invoice leaves the approvers' list. */
create or replace function public.tg_rks_invoice_approval_changed() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare a record;
begin
  if new.deleted_at is not null and old.deleted_at is null then
    for a in update public.rks_invoice_approvals set status = 'Withdrawn', closed_at = now() where invoice_id = new.id and status = 'Waiting' returning id loop
      perform public._rks_appr_clear(a.id);
    end loop;
    return new;
  end if;
  if new.locked_at is not null then return new; end if;
  for a in select x.id, x.tenant_id, x.sent_by, x.sent_ref, x.doc_kind from public.rks_invoice_approvals x
            where x.invoice_id = new.id and x.status in ('Waiting', 'Approved') and x.finalised_at is null
              and x.fingerprint is distinct from public._rks_appr_fingerprint(new.id)
  loop
    update public.rks_invoice_approvals set status = 'Changed', closed_at = now() where id = a.id;
    perform public._rks_appr_clear(a.id);
    if a.sent_by is not null and a.sent_by is distinct from auth.uid() then
      perform public.notify_user(a.tenant_id, a.sent_by, 'request_decided', a.doc_kind || ' ' || coalesce(a.sent_ref, '') || ' was changed after you sent it',
        'Send it for approval again. It starts from the first approver.', '/invoice-approvals?open=' || a.id);
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists zz_rks_invoice_approval_changed on public.invoices;
create trigger zz_rks_invoice_approval_changed after update of saved_at, deleted_at, subtotal, grand_total, party_id, party_name, invoice_date, currency on public.invoices
  for each row execute function public.tg_rks_invoice_approval_changed();

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- what the screens call

/* Send for approval. p_kind: what the invoice will be ('Proforma' or 'Tax Invoice' for a draft; a note is always itself). */
create or replace function public.rks_invoice_approval_send(p_invoice uuid, p_kind text default null, p_note text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; r public.rks_invoice_approval_rules%rowtype; v_kind text; v_fp text; v_id uuid; v_me text; w public.rks_invoice_approvals%rowtype;
begin
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() and made_in_erp and deleted_at is null for update;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  select * into r from public._rks_appr_rules(i.tenant_id);
  if r.tenant_id is null then raise exception 'Invoice approvals are for RKS only.' using errcode = 'restrict_violation'; end if;
  if not public.acc_gate_any(array['acc.invoice.create.use', 'acc.invoice.edit.use', 'acc.invoice.tax_invoice.use'], false) then
    raise exception 'You cannot send invoices for approval.' using errcode = 'insufficient_privilege';
  end if;
  if i.locked_at is not null then raise exception 'This invoice is already final.' using errcode = 'restrict_violation'; end if;
  if i.type <> 'AR' then raise exception 'Only invoices to customers go through these approvals.' using errcode = 'restrict_violation'; end if;
  v_kind := case when i.doc_kind = 'Proforma' then coalesce(nullif(p_kind, ''), 'Tax Invoice') else i.doc_kind end;
  if v_kind not in ('Proforma', 'Tax Invoice', 'Credit Note', 'Debit Note') or (i.doc_kind = 'Proforma' and v_kind not in ('Proforma', 'Tax Invoice')) then
    raise exception 'Choose Proforma or Tax Invoice.' using errcode = 'restrict_violation';
  end if;
  if not public._rks_appr_on(i.tenant_id, v_kind) then raise exception 'A % does not need these approvals.', lower(v_kind) using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.invoice_lines where invoice_id = i.id) then raise exception 'Add at least one item first.' using errcode = 'restrict_violation'; end if;
  if public._rks_appr_ok(i.id, v_kind) then raise exception 'This is already approved by all three. Nothing to send.' using errcode = 'restrict_violation'; end if;

  v_fp := public._rks_appr_fingerprint(i.id);
  select * into w from public.rks_invoice_approvals where invoice_id = i.id and status = 'Waiting' for update;
  if found then
    if w.fingerprint = v_fp and w.doc_kind = v_kind then
      raise exception 'Already sent. It is waiting for %.', public._rks_appr_name(public._rks_appr_user(i.tenant_id, w.step)) using errcode = 'restrict_violation';
    end if;
    update public.rks_invoice_approvals set status = 'Changed', closed_at = now() where id = w.id;
    perform public._rks_appr_clear(w.id);
  end if;

  -- Everything Create Tax Invoice checks (payment, UTR, KYC, papers, GSTIN, LUT, note reason) is checked now, not after three people have
  -- approved: it is created and undone again, so no number is used and nothing is kept.
  if v_kind <> 'Proforma' then
    begin
      perform set_config('app.rks_appr_dry', '1', true);
      perform public.create_tax_invoice(i.id);
      raise exception 'rks_appr_dry_ok' using errcode = 'RK001';
    exception when sqlstate 'RK001' then null;
    end;
    perform set_config('app.rks_appr_dry', '', true);
  end if;

  select name into v_me from public.profiles where id = auth.uid();
  insert into public.rks_invoice_approvals (tenant_id, invoice_id, doc_kind, fingerprint, sent_ref, sent_by, sent_by_name, sent_note)
  values (i.tenant_id, i.id, v_kind, v_fp, coalesce(i.erp_ref, i.invoice_no), auth.uid(), coalesce(v_me, 'Accounts'), nullif(left(trim(coalesce(p_note, '')), 1000), ''))
  returning id into v_id;
  perform public._rks_appr_tell_next(v_id);
  return v_id;
end $$;

/* Approve or reject, only by the person whose turn it is, and only for the exact invoice they opened (p_seen). The comment is optional. */
create or replace function public.rks_invoice_approval_decide(p_approval uuid, p_approve boolean, p_comment text default null, p_seen text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.rks_invoice_approvals%rowtype; i public.invoices%rowtype; v_inv uuid; v_turn uuid; v_me text; v_c text := nullif(left(trim(coalesce(p_comment, '')), 1000), ''); v_err text; v_no text;
begin
  if p_approve is null then raise exception 'Choose Approve or Reject.' using errcode = 'restrict_violation'; end if;
  -- the invoice first, then the request: the same order as sending and saving, so two people never wait on each other
  select x.invoice_id into v_inv from public.rks_invoice_approvals x where x.id = p_approval and x.tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  select * into i from public.invoices where id = v_inv for update;
  select * into a from public.rks_invoice_approvals where id = p_approval for update;
  if a.status <> 'Waiting' then
    return jsonb_build_object('result', 'closed', 'message', case a.status when 'Approved' then 'This invoice is already approved.' when 'Rejected' then 'This invoice was already rejected.'
      when 'Changed' then 'This invoice was changed after it was sent. It comes back to you once it is sent again.' else 'This invoice was taken back by Accounts.' end);
  end if;
  v_turn := public._rks_appr_user(a.tenant_id, a.step);
  if auth.uid() is distinct from v_turn then
    raise exception 'This invoice is waiting for %.', public._rks_appr_name(v_turn) using errcode = 'insufficient_privilege';
  end if;
  perform public._rks_appr_clear(a.id);
  if a.fingerprint is distinct from public._rks_appr_fingerprint(i.id) or (p_seen is not null and p_seen <> a.fingerprint) then
    update public.rks_invoice_approvals set status = 'Changed', closed_at = now() where id = a.id;
    return jsonb_build_object('result', 'closed', 'message', 'This invoice was changed after it was sent. It comes back to you once it is sent again.');
  end if;

  v_me := public._rks_appr_name(auth.uid());
  insert into public.rks_invoice_approval_steps (approval_id, tenant_id, step, decision, comment, decided_by, decided_by_name)
  values (a.id, a.tenant_id, a.step, case when p_approve then 'Approved' else 'Rejected' end, v_c, auth.uid(), v_me);

  if not p_approve then
    update public.rks_invoice_approvals set status = 'Rejected', closed_at = now() where id = a.id;
    if a.sent_by is not null then
      perform public.notify_user(a.tenant_id, a.sent_by, 'request_decided', a.doc_kind || ' ' || coalesce(a.sent_ref, '') || ' was rejected by ' || v_me,
        coalesce(v_c, 'No comment given') || ' · correct it and send it again', '/invoice-approvals?open=' || a.id);
    end if;
    return jsonb_build_object('result', 'rejected');
  end if;

  if a.step < 3 then
    update public.rks_invoice_approvals set step = a.step + 1 where id = a.id;
    perform public._rks_appr_tell_next(a.id);
    return jsonb_build_object('result', 'next', 'next', public._rks_appr_name(public._rks_appr_user(a.tenant_id, a.step + 1)));
  end if;

  update public.rks_invoice_approvals set status = 'Approved', closed_at = now() where id = a.id;
  if a.doc_kind <> 'Proforma' then
    -- the third approval makes it final. If something else changed since it was sent (a payment taken off, a month closed), the approval
    -- stands and Accounts sees why it could not be created.
    begin
      perform public.create_tax_invoice(i.id);
      update public.rks_invoice_approvals set finalised_at = now(), final_error = null where id = a.id;
    exception when others then
      get stacked diagnostics v_err = message_text;
      update public.rks_invoice_approvals set final_error = left(v_err, 500) where id = a.id;
    end;
  end if;
  select coalesce(erp_ref, invoice_no) into v_no from public.invoices where id = i.id;
  if a.sent_by is not null then
    perform public.notify_user(a.tenant_id, a.sent_by, 'request_decided',
      case when v_err is not null then a.doc_kind || ' ' || coalesce(a.sent_ref, '') || ' is approved but not created yet'
           when a.doc_kind = 'Proforma' then 'Proforma ' || coalesce(v_no, '') || ' is approved' else a.doc_kind || ' ' || coalesce(v_no, '') || ' is approved and final' end,
      coalesce(v_err, coalesce(i.party_name, 'Customer') || case when a.doc_kind = 'Proforma' then ' · it can go to the customer' else ' · it can go to the customer and Zoho' end),
      '/invoice-approvals?open=' || a.id);
  end if;
  return jsonb_build_object('result', 'approved', 'number', v_no, 'final', v_err is null, 'problem', v_err);
end $$;

/* Accounts takes an invoice back while it is still waiting. */
create or replace function public.rks_invoice_approval_take_back(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.rks_invoice_approvals%rowtype;
begin
  select * into a from public.rks_invoice_approvals where id = p_approval and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if auth.uid() is distinct from a.sent_by then raise exception 'Only % can take this back.', coalesce(a.sent_by_name, 'the person who sent it') using errcode = 'insufficient_privilege'; end if;
  if a.status <> 'Waiting' then raise exception 'This is no longer waiting.' using errcode = 'restrict_violation'; end if;
  update public.rks_invoice_approvals set status = 'Withdrawn', closed_at = now() where id = a.id;
  perform public._rks_appr_clear(a.id);
end $$;

/* Which documents need the approvals, and who gives them in order. Null where there are none (Kinetic, Fedrex). */
create or replace function public.rks_invoice_approval_setup() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('Proforma', r.on_proforma, 'Tax Invoice', r.on_tax_invoice, 'Credit Note', r.on_credit_note, 'Debit Note', r.on_debit_note,
                            'people', jsonb_build_array(public._rks_appr_name(r.first_user), public._rks_appr_name(r.second_user), public._rks_appr_name(r.third_user)))
    from public._rks_appr_rules(public.auth_tenant_id()) r where r.tenant_id is not null and public._rks_appr_may_see(r.tenant_id) $$;

/* One request as the screens show it. */
create or replace function public._rks_appr_json(p_approval uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'id', a.id, 'invoice_id', a.invoice_id, 'doc_kind', a.doc_kind, 'status', a.status, 'step', a.step, 'seen', a.fingerprint,
    'ref', case when i.locked_at is not null then coalesce(i.erp_ref, i.invoice_no) else coalesce(a.sent_ref, i.erp_ref, i.invoice_no) end,
    'party', i.party_name, 'currency', i.currency, 'total', coalesce(i.grand_total, i.total_inr), 'invoice_date', i.invoice_date,
    'ff_id', i.ff_shipment_id, 'booking', (select s.ref from public.ff_shipments s where s.id = i.ff_shipment_id),
    'sent_by', a.sent_by_name, 'sent_by_me', a.sent_by = auth.uid(), 'sent_note', a.sent_note, 'sent_at', a.sent_at, 'closed_at', a.closed_at,
    'final', a.finalised_at is not null or i.locked_at is not null, 'final_error', case when i.locked_at is null then a.final_error end,
    'for_me', a.status = 'Waiting' and auth.uid() = public._rks_appr_user(a.tenant_id, a.step),
    'latest', not exists (select 1 from public.rks_invoice_approvals b where b.invoice_id = a.invoice_id and b.sent_at > a.sent_at),
    'people', (select jsonb_agg(jsonb_build_object('step', n, 'name', coalesce(s.decided_by_name, public._rks_appr_name(public._rks_appr_user(a.tenant_id, n))),
                                 'decision', s.decision, 'comment', s.comment, 'at', s.decided_at) order by n)
                 from generate_series(1, 3) n left join public.rks_invoice_approval_steps s on s.approval_id = a.id and s.step = n))
    from public.rks_invoice_approvals a join public.invoices i on i.id = a.invoice_id where a.id = p_approval $$;

/* The approval screen: everything waiting, and the last 200 closed ones. */
create or replace function public.rks_invoice_approval_list() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public._rks_appr_may_see(v_t) then raise exception 'You cannot open invoice approvals.' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(public._rks_appr_json(z.id) order by z.w desc, case when z.w then z.sent_at end, z.sent_at desc)
    from ((select a.id, a.sent_at, true w from public.rks_invoice_approvals a join public.invoices i on i.id = a.invoice_id and i.deleted_at is null
            where a.tenant_id = v_t and a.status = 'Waiting')
          union all
          (select a.id, a.sent_at, false from public.rks_invoice_approvals a join public.invoices i on i.id = a.invoice_id and i.deleted_at is null
            where a.tenant_id = v_t and a.status <> 'Waiting' order by a.sent_at desc limit 200)) z), '[]'::jsonb);
end $$;

/* How many wait for the signed-in person (the number on the menu). 0 for everyone else, on any company. */
create or replace function public.rks_invoice_approval_count() returns integer
language sql stable security definer set search_path to 'public' as $$
  select count(*)::int from public.rks_invoice_approvals a join public.invoices i on i.id = a.invoice_id and i.deleted_at is null
   where a.tenant_id = public.auth_tenant_id() and a.status = 'Waiting' and auth.uid() = public._rks_appr_user(a.tenant_id, a.step) $$;

/* For the invoice screens and the PDF: what each invoice still needs, and its latest request. Nothing comes back for other companies. */
create or replace function public.rks_invoice_approval_states(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); r public.rks_invoice_approval_rules%rowtype;
begin
  select * into r from public._rks_appr_rules(v_t);
  if r.tenant_id is null or not public._rks_appr_may_see(v_t) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'invoice_id', i.id,
      -- the document as it stands may not go out yet
      'hold', i.locked_at is null and public._rks_appr_on(v_t, i.doc_kind) and not (i.doc_kind = 'Proforma' and i.created_at < r.starts_at) and not public._rks_appr_ok(i.id, i.doc_kind),
      -- it needs (another) round before it can be made final
      'needs_final', i.locked_at is null and public._rks_appr_on(v_t, case when i.doc_kind = 'Proforma' then 'Tax Invoice' else i.doc_kind end)
                     and not public._rks_appr_ok(i.id, case when i.doc_kind = 'Proforma' then 'Tax Invoice' else i.doc_kind end),
      'request', (select public._rks_appr_json(a.id) from public.rks_invoice_approvals a where a.invoice_id = i.id order by a.sent_at desc limit 1)))
    from public.invoices i where i.id = any (p_ids) and i.tenant_id = v_t and i.type = 'AR' and i.made_in_erp and i.deleted_at is null), '[]'::jsonb);
end $$;

-- only the seven functions the screens use are open, and only to signed-in people
do $$ declare f text; begin
  foreach f in array array['_rks_appr_rules(uuid)', '_rks_appr_on(uuid,text)', '_rks_appr_fingerprint(uuid)', '_rks_appr_ok(uuid,text)', '_rks_appr_user(uuid,integer)', '_rks_appr_name(uuid)',
                           '_rks_appr_may_see(uuid)', '_rks_appr_tell_next(uuid)', '_rks_appr_clear(uuid)', '_rks_appr_json(uuid)', 'guard_rks_invoice_approval()', 'tg_rks_invoice_approval_changed()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['rks_invoice_approval_send(uuid,text,text)', 'rks_invoice_approval_decide(uuid,boolean,text,text)', 'rks_invoice_approval_take_back(uuid)',
                           'rks_invoice_approval_list()', 'rks_invoice_approval_count()', 'rks_invoice_approval_setup()', 'rks_invoice_approval_states(uuid[])'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- the phone notification job also carries "needs your approval"
do $$ declare v text; n text; begin
  select pg_get_functiondef('public._push_collect(uuid,uuid,text)'::regprocedure) into v;
  if v like '%''invoice_approval''%' then return; end if;
  n := replace(v, 'x.type in (''mention'', ''work_assigned'',', 'x.type in (''invoice_approval'', ''mention'', ''work_assigned'',');
  if n = v then raise exception '2660: the phone notification list was not found in _push_collect'; end if;
  execute n;
end $$;

-- Seema Singh Khurana, then Siddharth Singh, then Capt. Rohit Khurana
insert into public.rks_invoice_approval_rules (tenant_id, first_user, second_user, third_user)
values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', '75e73303-a118-4169-a636-e74549d5e03e', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', '2aee237f-6dc4-4a4a-8fc6-4d77839cd579')
on conflict (tenant_id) do nothing;

notify pgrst, 'reload schema';
