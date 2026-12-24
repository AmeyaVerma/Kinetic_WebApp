-- 3300 (F1). An invoice becomes Paid only through a recorded payment.
-- Two doors let any staff login mark an invoice Paid with no payment, which also lifted the delivery order block:
--  1. request_mark_paid took any staff login and a made-up reference, and marked RKS and freight invoices Paid at once;
--  2. a person who may edit invoices could write status, paid_at and paid_amount on the row itself.
-- Now, for every company, the browser can never write those fields (guard_invoice_paid, a new trigger; guard_erp_invoice is not touched), and inside the
-- database Paid needs real receipts that settle the invoice, Zoho's own Paid status, or, outside RKS, a payment request an approver agreed to.
-- Kept working: record_receipt, bank matches, the TDS declaration trigger, record_zoho_status, create_tax_invoice on a paid proforma.

create or replace function public.guard_invoice_paid() returns trigger language plpgsql set search_path to 'public' as $$
-- not security definer on purpose: current_user is 'authenticated' only when the browser writes the row itself, never inside our own functions
declare v_direct boolean := current_user in ('authenticated', 'anon'); v_new boolean;
begin
  if tg_op = 'INSERT' then
    if v_direct and (coalesce(new.status, '') in ('Paid', 'Zoho synced') or new.paid_at is not null or new.zoho_status is not null or new.zoho_invoice_id is not null) then
      raise exception 'An invoice becomes Paid only when its payment is recorded.' using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;
  if v_direct and (
       (new.paid_at, new.paid_amount, new.paid_method, new.paid_reference, new.paid_proof_path, new.paid_marked_by, new.paid_approved_by, new.zoho_status, new.zoho_invoice_id, new.made_in_erp, new.type)
       is distinct from
       (old.paid_at, old.paid_amount, old.paid_method, old.paid_reference, old.paid_proof_path, old.paid_marked_by, old.paid_approved_by, old.zoho_status, old.zoho_invoice_id, old.made_in_erp, old.type)
    or (new.status is distinct from old.status and (coalesce(new.status, '') in ('Paid', 'Zoho synced', 'Cancelled', 'Void') or coalesce(old.status, '') in ('Paid', 'Zoho synced', 'Cancelled', 'Void')))) then
    raise exception 'An invoice becomes Paid only when its payment is recorded. Use Paid on the invoice.' using errcode = 'insufficient_privilege';
  end if;
  v_new := (coalesce(new.status, '') = 'Paid' and coalesce(old.status, '') <> 'Paid') or (new.paid_at is not null and old.paid_at is null);
  if v_new and auth.uid() is not null and coalesce(current_setting('app.zoho_fn', true), '') <> '1'
     and not (coalesce(current_setting('app.paid_fn', true), '') = '1' and not public._rks_tenant(new.tenant_id))
     and not (exists (select 1 from public.invoice_receipts r where r.invoice_id = new.id and r.voided_at is null) and public._invoice_balance(new.id) <= 0.005) then
    raise exception 'An invoice becomes Paid only when its payment is recorded. Use Paid on the invoice.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
revoke all on function public.guard_invoice_paid() from public, anon, authenticated;
drop trigger if exists zz_guard_invoice_paid on public.invoices;
create trigger zz_guard_invoice_paid before insert or update on public.invoices for each row execute function public.guard_invoice_paid();

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    -- the right is asked before anything else, so a refusal no longer tells the invoice total
    array['public.request_mark_paid(uuid,text,numeric,text,date,text)', $a$  if not public.is_staff_writer() then raise exception 'Only staff can record a payment.' using errcode = 'insufficient_privilege'; end if;
$a$, $b$  if not public.is_staff_writer() then raise exception 'Only staff can record a payment.' using errcode = 'insufficient_privilege'; end if;
  if public._rks_tenant(public.auth_tenant_id()) then raise exception 'Record the payment with Paid on the invoice.' using errcode = 'insufficient_privilege'; end if; -- 3300
$b$],
    -- Kinetic freight still marks paid at once, but only a person with the payments right
    array['public.request_mark_paid(uuid,text,numeric,text,date,text)', $a$  if p_amount is null or round(p_amount, 2)$a$, $b$  if public.ff_rks_invoice(v_inv.tenant_id, v_inv.booking_id) and not public.acc_gate('acc.receipts.use', public.can_write_accounts()) then
    raise exception 'Only Finance and Admin record payments.' using errcode = 'insufficient_privilege'; -- 3300
  end if;
  if p_amount is null or round(p_amount, 2)$b$],
    array['public.request_mark_paid(uuid,text,numeric,text,date,text)', $a$  if v_direct then
    update public.invoices$a$, $b$  if v_direct then
    perform set_config('app.paid_fn', '1', true); -- 3300
    update public.invoices$b$],
    array['public.request_mark_paid(uuid,text,numeric,text,date,text)', $a$    returning document_request_id into v_doc;
$a$, $b$    returning document_request_id into v_doc;
    perform set_config('app.paid_fn', '', true);
$b$],
    array['public.apply_approved_payment()', $a$    update public.invoices
       set paid_at $a$, $b$    perform set_config('app.paid_fn', '1', true); -- 3300: an approver agreed
    update public.invoices
       set paid_at $b$],
    array['public.apply_approved_payment()', $a$    returning document_request_id into v_doc;
$a$, $b$    returning document_request_id into v_doc;
    perform set_config('app.paid_fn', '', true);
$b$],
    -- the unpaid list gave everybody the invoice totals
    array['public.unpaid_release_invoices(uuid,uuid)', $a$i.zoho_invoice_number, i.grand_total, i.currency from$a$, $b$i.zoho_invoice_number, case when (select public.can_read_invoices()) then i.grand_total end, i.currency from$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3300: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
