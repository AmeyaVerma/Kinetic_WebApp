-- 1940 · RKS: an Admin can delete a created invoice (Ameya 19 Dec: "add an option for the admin to delete an invoice").
-- File only: NOT applied. Run by Ameya when he says so, as one transaction. Undo: 1940_undo.sql. Proof: 1940_proof.sql.
--
-- Until now delete_invoice() deletes drafts only and refuses a created (locked) Tax Invoice ("cancel it with a Credit Note").
-- This adds a second Delete, RKS only, for an Admin, that also takes a created Tax Invoice, Debit Note or Credit Note:
--   1. invoice_delete_log: one row per delete with who, when, the reason, what happened to the payments and a full snapshot
--      (the invoice, its lines and its receipts as they were). Read by the company's Admins only; nobody writes it directly.
--   2. rks_invoice_delete_preview(id): what the confirm box shows (number, customer, amount, payments, and why it is refused if it is).
--   3. rks_admin_delete_invoice(id, reason, payments): the delete itself. Admin only (the database checks the role; staff cannot
--      call it or write deleted_at themselves). Refused when the invoice is in Zoho (id, number or push time), a Zoho push started in the
--      last 15 minutes, it carries an e-invoice / IRN, it has a live credit or debit note against it, or its date is in a closed period.
--      payments = 'void': every live receipt on it is voided with the reason. 'credit': same, and each paid amount becomes a customer
--      advance (party_advances, Received) that Finance can apply to another invoice. A receipt that came from an advance goes back to
--      that advance either way. TDS on a receipt is not carried into credit.
--      It is a soft delete: the invoice moves to Accounts > Deleted (30 days) and every list, report and total drops it.
--      The number is never reused and the number series is not touched. Invoice terms are not touched.
--   4. Guards (RKS only): a created invoice is soft-deleted only through (3); a deleted invoice cannot be paid, published, pushed to
--      Zoho or credited; restoring a created invoice is Admin only and puts the voided receipts back and voids the credit made.
--   5. Booking steps: the invoice and payment steps that Invoicing ticked are unticked when no created invoice is left to back them.
--   6. Five lists that read invoices directly (customer statement, credit used x2, unpaid release invoices, Zoho payment
--      suggestions) drop deleted RKS invoices. Kinetic and Fedrex behave exactly as before.

-- 1. log ---------------------------------------------------------------------------------------------------------------------------
create table if not exists public.invoice_delete_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  invoice_id uuid not null,
  invoice_number text,
  doc_kind text,
  party_id uuid,
  party_name text,
  currency text,
  grand_total numeric,
  reason text not null,
  payments text not null check (payments in ('void', 'credit')),
  receipts_voided uuid[] not null default '{}',
  advances_made uuid[] not null default '{}',
  snapshot jsonb not null,
  deleted_by uuid,
  deleted_by_name text,
  deleted_at timestamptz not null default now(),
  restored_at timestamptz,
  restored_by_name text
);
create index if not exists invoice_delete_log_invoice_idx on public.invoice_delete_log (invoice_id, deleted_at desc);
alter table public.invoice_delete_log enable row level security;
revoke all on public.invoice_delete_log from anon, authenticated;
grant select on public.invoice_delete_log to authenticated;
drop policy if exists "admins read invoice delete log" on public.invoice_delete_log;
create policy "admins read invoice delete log" on public.invoice_delete_log for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');

-- 2. why an invoice cannot be deleted (null = it can) -------------------------------------------------------------------------------
create or replace function public._rks_invoice_delete_blocker(p_id uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare inv public.invoices%rowtype; v_irn boolean; v_notes text;
begin
  select * into inv from public.invoices where id = p_id;
  if not found then return 'That invoice does not exist.'; end if;
  if inv.deleted_at is not null then return 'This invoice is already deleted.'; end if;
  if not coalesce(inv.made_in_erp, false) then return 'Only an invoice made in ShippingDesk can be deleted here.'; end if;
  if inv.zoho_invoice_id is not null or nullif(trim(coalesce(inv.zoho_invoice_number, '')), '') is not null or inv.zoho_pushed_at is not null then
    return 'This invoice is in Zoho' || coalesce(' as ' || nullif(trim(inv.zoho_invoice_number), ''), '')
      || ', so it cannot be deleted. Cancel it with a Credit Note so Zoho and the GST return stay the same.';
  end if;
  if inv.zoho_push_attempt is not null and inv.zoho_push_attempt > now() - interval '15 minutes' then
    return 'A Zoho push of this invoice started a few minutes ago. Wait until it shows Pushed or Failed, then try again.';
  end if;
  -- no IRN column today; if one is added (irn, e_invoice_*, einvoice_*, ack_no) and it is filled, the invoice is an e-invoice
  select exists (select 1 from jsonb_each(to_jsonb(inv)) e
                  where e.key ~* '(^irn$|_irn$|^irn_|e_?invoice|ack_no)' and jsonb_typeof(e.value) not in ('null', 'boolean')
                    and e.value::text <> '""') into v_irn;
  if v_irn then return 'This invoice has an e-invoice (IRN), so it cannot be deleted. Cancel it with a Credit Note.'; end if;
  select string_agg(coalesce(c.erp_ref, c.invoice_no, 'a draft ' || lower(coalesce(c.doc_kind, 'note'))), ', ') into v_notes
    from public.invoices c
   where c.against_invoice_id = inv.id and c.deleted_at is null and coalesce(c.status, '') not in ('Cancelled', 'Void');
  if v_notes is not null then return 'This invoice has a credit or debit note against it (' || v_notes || '). Delete that note first.'; end if;
  if public.period_is_closed(inv.tenant_id, coalesce(inv.invoice_date, inv.created_at::date)) then
    return 'This invoice is dated in a closed period. Reopen the period first.';
  end if;
  return null;
end $$;
revoke all on function public._rks_invoice_delete_blocker(uuid) from public, anon, authenticated;

-- 3. booking steps after a delete or a restore ------------------------------------------------------------------------------------
-- ff_invoice_step_sync() only ticks. When the last created invoice of a kind goes, the step Invoicing ticked is unticked (and its date
-- row cleared) so the booking does not show an invoice or a payment that is no longer there. A tick made by a person is left alone.
create or replace function public._rks_invoice_steps_resync(p_ff uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.ff_shipments%rowtype; pre text; v_fr boolean; v_lo boolean; v_n int; v_tot numeric; v_rec numeric; c text;
begin
  if p_ff is null then return; end if;
  select * into s from public.ff_shipments where id = p_ff and deleted_at is null;
  if not found or s.booking_type is null or not public.is_rks_tenant(s.tenant_id) then return; end if;
  pre := case when s.booking_type = 'Import' then 'imp_' else 'exp_' end;
  select coalesce(bool_or(exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ilike '%freight%')), false),
         coalesce(bool_or(exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars not ilike '%freight%')), false),
         count(*), coalesce(sum(i.total_inr), 0)
    into v_fr, v_lo, v_n, v_tot from public.invoices i
   where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null and i.cancelled_at is null and i.is_test = false;
  select coalesce(sum(case when r.currency = 'INR' or r.currency is null then r.amount else r.amount * coalesce(i.fx_rate, 1) end), 0)
    into v_rec from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id
   where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and i.is_test = false and r.voided_at is null;
  for c in
    select x from (values
      (case when not v_fr then case when pre = 'imp_' then 'imp_cust_freight_inv' else 'exp_freight_invoice' end end),
      (case when not v_lo then case when pre = 'imp_' then 'imp_cust_local_inv' else 'exp_local_invoice' end end),
      (case when v_n = 0 or v_tot - v_rec > 0.005 then pre || 'payment' end)) v(x)
     where x is not null
  loop
    perform public.ff_auto_untick(p_ff, c, 'Invoicing', 'Invoice deleted');
    delete from public.ff_step_dates d where d.ff_shipment_id = p_ff and d.step_code = c and d.updated_by_name = 'Invoicing';
  end loop;
  perform public.ff_invoice_step_sync(p_ff);
end $$;
revoke all on function public._rks_invoice_steps_resync(uuid) from public, anon, authenticated;

-- 4. what the confirm box shows -------------------------------------------------------------------------------------------------
create or replace function public.rks_invoice_delete_preview(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare inv public.invoices%rowtype;
begin
  if public.auth_role() is distinct from 'admin' then raise exception 'Only an Admin can delete an invoice.' using errcode = 'insufficient_privilege'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if not public.is_rks_tenant(inv.tenant_id) then raise exception 'This Delete is for RKS invoices only.' using errcode = 'restrict_violation'; end if;
  return jsonb_build_object(
    'number', coalesce(inv.erp_ref, inv.invoice_no, 'Draft'),
    'doc_kind', inv.doc_kind,
    'party', inv.party_name,
    'has_party', inv.party_id is not null,
    'currency', coalesce(inv.currency, 'INR'),
    'total', coalesce(inv.grand_total, inv.total_inr, 0),
    'blocked', public._rks_invoice_delete_blocker(inv.id),
    'receipts', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'received_on', r.received_on, 'amount', r.amount, 'tds', r.tds_amount, 'currency', r.currency, 'mode', r.mode,
        'reference', r.reference, 'from_advance', exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id)) order by r.received_on, r.created_at)
      from public.invoice_receipts r where r.invoice_id = inv.id and r.voided_at is null), '[]'::jsonb));
end $$;
revoke all on function public.rks_invoice_delete_preview(uuid) from public, anon;
grant execute on function public.rks_invoice_delete_preview(uuid) to authenticated;

-- 5. the delete -------------------------------------------------------------------------------------------------------------------
create or replace function public.rks_admin_delete_invoice(p_id uuid, p_reason text, p_payments text default 'void') returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype; v_block text; v_me text; v_no text; r record; v_fx numeric; v_adv uuid; v_log uuid;
        v_rcpts uuid[] := '{}'; v_advs uuid[] := '{}'; v_back int := 0; v_snap jsonb;
begin
  if public.auth_role() is distinct from 'admin' then raise exception 'Only an Admin can delete an invoice.' using errcode = 'insufficient_privilege'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Pick a reason from the list and add a short note.' using errcode = 'restrict_violation'; end if;
  if p_payments is null or p_payments not in ('void', 'credit') then
    raise exception 'Choose what happens to the payments on it: void them, or keep them as customer credit.' using errcode = 'restrict_violation';
  end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if not public.is_rks_tenant(inv.tenant_id) then raise exception 'This Delete is for RKS invoices only.' using errcode = 'restrict_violation'; end if;
  v_block := public._rks_invoice_delete_blocker(inv.id);
  if v_block is not null then raise exception '%', v_block using errcode = 'restrict_violation'; end if;
  if p_payments = 'credit' and inv.party_id is null
     and exists (select 1 from public.invoice_receipts x where x.invoice_id = inv.id and x.voided_at is null and x.amount > 0) then
    raise exception 'This invoice has no customer on it, so its payments cannot be kept as credit. Choose Void.' using errcode = 'restrict_violation';
  end if;

  v_no := coalesce(inv.erp_ref, inv.invoice_no, 'Draft');
  select name into v_me from public.profiles where id = auth.uid();
  v_snap := jsonb_build_object(
    'invoice', to_jsonb(inv),
    'lines', coalesce((select jsonb_agg(to_jsonb(l)) from public.invoice_lines l where l.invoice_id = inv.id), '[]'::jsonb),
    'receipts', coalesce((select jsonb_agg(to_jsonb(x)) from public.invoice_receipts x where x.invoice_id = inv.id), '[]'::jsonb));

  for r in
    select x.*, exists (select 1 from public.party_advance_uses u where u.receipt_id = x.id) as from_adv
      from public.invoice_receipts x where x.invoice_id = inv.id and x.voided_at is null order by x.received_on, x.created_at
  loop
    update public.invoice_receipts set voided_at = now(), voided_by_name = coalesce(v_me, 'Admin'),
           void_reason = left('Invoice ' || v_no || ' deleted: ' || trim(p_reason), 500)
     where id = r.id;
    v_rcpts := v_rcpts || r.id;
    if r.from_adv then v_back := v_back + 1;
    elsif p_payments = 'credit' and r.amount > 0 then
      v_fx := case when coalesce(r.currency, 'INR') = 'INR' then 1 else coalesce(nullif(inv.fx_rate, 0), nullif(inv.fx_rate_used, 0), 1) end;
      insert into public.party_advances (tenant_id, party_id, direction, paid_on, currency, amount, fx_rate, amount_inr, mode, reference, note, created_by_name)
      values (inv.tenant_id, inv.party_id, 'Received', r.received_on, coalesce(r.currency, 'INR'), r.amount, v_fx, round(r.amount * v_fx, 2),
              coalesce(nullif(trim(r.mode), ''), 'Bank transfer'), r.reference,
              left('Payment kept as credit when invoice ' || v_no || ' was deleted', 300), coalesce(v_me, 'Admin'))
      returning id into v_adv;
      v_advs := v_advs || v_adv;
    end if;
  end loop;

  perform set_config('app.erp_invoice_fn', '1', true);
  perform set_config('app.rks_invoice_delete', '1', true);
  update public.invoices set deleted_at = now(), deleted_by = coalesce(v_me, 'Admin'), delete_reason = trim(p_reason) where id = inv.id;
  perform set_config('app.rks_invoice_delete', '', true);
  perform set_config('app.erp_invoice_fn', '', true);

  insert into public.invoice_delete_log (tenant_id, invoice_id, invoice_number, doc_kind, party_id, party_name, currency, grand_total, reason, payments,
                                         receipts_voided, advances_made, snapshot, deleted_by, deleted_by_name)
  values (inv.tenant_id, inv.id, v_no, inv.doc_kind, inv.party_id, inv.party_name, inv.currency, coalesce(inv.grand_total, inv.total_inr), trim(p_reason), p_payments,
          v_rcpts, v_advs, v_snap, auth.uid(), coalesce(v_me, 'Admin'))
  returning id into v_log;

  perform public._rks_invoice_steps_resync(inv.ff_shipment_id);
  return jsonb_build_object('number', v_no, 'receipts_voided', cardinality(v_rcpts), 'credit_made', cardinality(v_advs),
                            'back_to_advance', v_back, 'log_id', v_log);
end $$;
revoke all on function public.rks_admin_delete_invoice(uuid, text, text) from public, anon;
grant execute on function public.rks_admin_delete_invoice(uuid, text, text) to authenticated;

-- 6. guards on invoices (RKS only) ----------------------------------------------------------------------------------------------
create or replace function public.guard_rks_deleted_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'INSERT' then
    if new.against_invoice_id is not null and exists (select 1 from public.invoices a where a.id = new.against_invoice_id and a.deleted_at is not null) then
      raise exception 'That invoice is deleted. Restore it first.' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  -- a created invoice is soft-deleted only through rks_admin_delete_invoice()
  if old.deleted_at is null and new.deleted_at is not null and (old.locked_at is not null or old.doc_kind = 'Tax Invoice')
     and coalesce(current_setting('app.rks_invoice_delete', true), '') <> '1' then
    raise exception 'A created invoice is deleted with Delete (Admin only, with a reason).' using errcode = 'insufficient_privilege';
  end if;
  if old.deleted_at is not null and new.deleted_at is null and (old.locked_at is not null or old.doc_kind = 'Tax Invoice')
     and auth.uid() is not null and public.auth_role() is distinct from 'admin' then
    raise exception 'Only an Admin can restore a created invoice.' using errcode = 'insufficient_privilege';
  end if;
  if new.against_invoice_id is distinct from old.against_invoice_id and new.against_invoice_id is not null
     and exists (select 1 from public.invoices a where a.id = new.against_invoice_id and a.deleted_at is not null) then
    raise exception 'That invoice is deleted. Restore it first.' using errcode = 'restrict_violation';
  end if;
  -- a deleted invoice stays as it was: no payment, publish, Tax Invoice or Zoho step on it
  if old.deleted_at is not null and new.deleted_at is not null and (
       (new.status, new.paid_at, new.paid_amount, new.published_to_portal, new.locked_at, new.doc_kind, new.grand_total, new.total_inr,
        new.zoho_invoice_id, new.zoho_invoice_number, new.zoho_status, new.zoho_pushed_at, new.zoho_push_attempt, new.zoho_push_attempts, new.tax_invoice_at)
       is distinct from
       (old.status, old.paid_at, old.paid_amount, old.published_to_portal, old.locked_at, old.doc_kind, old.grand_total, old.total_inr,
        old.zoho_invoice_id, old.zoho_invoice_number, old.zoho_status, old.zoho_pushed_at, old.zoho_push_attempt, old.zoho_push_attempts, old.tax_invoice_at)) then
    raise exception 'This invoice is deleted. Restore it first.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
revoke all on function public.guard_rks_deleted_invoice() from public, anon, authenticated;
drop trigger if exists zz_guard_rks_deleted_invoice on public.invoices;
create trigger zz_guard_rks_deleted_invoice before insert or update on public.invoices
  for each row execute function public.guard_rks_deleted_invoice();

-- no new receipt on a deleted invoice
create or replace function public.guard_rks_receipt_deleted_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.invoices i where i.id = new.invoice_id and i.deleted_at is not null and public.is_rks_tenant(i.tenant_id)) then
    raise exception 'This invoice is deleted. Restore it first.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
revoke all on function public.guard_rks_receipt_deleted_invoice() from public, anon, authenticated;
drop trigger if exists ab_guard_rks_receipt_deleted_invoice on public.invoice_receipts;
create trigger ab_guard_rks_receipt_deleted_invoice before insert on public.invoice_receipts
  for each row execute function public.guard_rks_receipt_deleted_invoice();

-- restoring (Accounts > Deleted > Restore, or the bin) puts the payments back
create or replace function public.tg_rks_invoice_restored() returns trigger
language plpgsql security definer set search_path = public as $$
declare lg public.invoice_delete_log%rowtype; v_me text; u record;
begin
  select * into lg from public.invoice_delete_log where invoice_id = new.id and restored_at is null order by deleted_at desc limit 1 for update;
  if not found then return null; end if;
  if exists (select 1 from public.party_advance_uses x left join public.invoice_receipts y on y.id = x.receipt_id
              where x.advance_id = any (lg.advances_made) and (x.receipt_id is null or y.voided_at is null)) then
    raise exception 'Some of the customer credit made when this invoice was deleted has been used on another invoice, so its payment cannot be put back. Undo that use first.'
      using errcode = 'restrict_violation';
  end if;
  -- a receipt that came from an advance: that advance must still have the money
  for u in select x.advance_id, x.amount_inr from public.party_advance_uses x where x.receipt_id = any (lg.receipts_voided) loop
    if public._advance_unapplied(u.advance_id) < u.amount_inr - 0.5 then
      raise exception 'The advance this invoice was paid from has since been used elsewhere, so its payment cannot be put back. Undo that use first.'
        using errcode = 'restrict_violation';
    end if;
  end loop;
  select name into v_me from public.profiles where id = auth.uid();
  update public.party_advances set voided_at = now(), voided_by_name = coalesce(v_me, 'Admin'),
         void_reason = 'Invoice ' || coalesce(lg.invoice_number, '') || ' restored'
   where id = any (lg.advances_made) and voided_at is null;
  update public.invoice_receipts set voided_at = null, voided_by_name = null, void_reason = null
   where id = any (lg.receipts_voided) and invoice_id = new.id and voided_at is not null;
  update public.invoice_delete_log set restored_at = now(), restored_by_name = coalesce(v_me, 'Admin') where id = lg.id;
  perform public._rks_invoice_steps_resync(new.ff_shipment_id);
  return null;
end $$;
revoke all on function public.tg_rks_invoice_restored() from public, anon, authenticated;
drop trigger if exists zz_rks_invoice_restored on public.invoices;
create trigger zz_rks_invoice_restored after update of deleted_at on public.invoices
  for each row when (old.deleted_at is not null and new.deleted_at is null) execute function public.tg_rks_invoice_restored();

-- 7. lists that read invoices directly drop deleted RKS invoices (patched in place, so other edits to them stay) --------------------
create or replace function public._p1940(p_fn regprocedure, p_from text, p_to text) returns void
language plpgsql set search_path = public as $$
declare def text := pg_get_functiondef(p_fn);
begin
  if position(p_to in def) > 0 then return; end if;   -- already patched
  if position(p_from in def) = 0 then raise exception '1940: % did not match; nothing changed.', p_fn; end if;
  execute replace(def, p_from, p_to);
end $$;

select public._p1940('public.account_statement(uuid)'::regprocedure,
  $a$where i.tenant_id = public.auth_tenant_id() and i.party_id = p_party$a$,
  $b$where i.tenant_id = public.auth_tenant_id() and i.party_id = p_party and (i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$);
select public._p1940('public.credit_position(uuid,uuid)'::regprocedure,
  $a$where i.party_id = p_party and i.tenant_id = p_tenant and i.paid_at is null$a$,
  $b$where i.party_id = p_party and i.tenant_id = p_tenant and i.paid_at is null and (i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$);
select public._p1940('public.customer_credit(uuid)'::regprocedure,
  $a$where i.party_id = p_party and i.tenant_id = public.auth_tenant_id()$a$,
  $b$where i.party_id = p_party and i.tenant_id = public.auth_tenant_id() and (i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$);
select public._p1940('public.unpaid_release_invoices(uuid,uuid)'::regprocedure,
  $a$where i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice'$a$,
  $b$where i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and (i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$);
select public._p1940('public.zoho_payment_suggestions_all()'::regprocedure,
  $a$where s.tenant_id = public.auth_tenant_id() and s.status = 'Pending'$a$,
  $b$where s.tenant_id = public.auth_tenant_id() and s.status = 'Pending' and (i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$);
drop function public._p1940(regprocedure, text, text);
