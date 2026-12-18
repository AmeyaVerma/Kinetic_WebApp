-- 1202 "Tell RKS you have paid" (docs/PORTAL_PLAN.md, phase 3; pack screen R07).
--
-- A customer reports a payment on one of its own published invoices. The report sits in its own columns: paid_at,
-- paid_amount and paid_reference stay staff-only, because document release reads them and only staff confirm a
-- payment against the bank. (The pack suggested writing paid_reference and paid_amount directly; keeping the
-- customer's report apart is the safer reading of "staff confirm against the bank and mark Paid".)
-- Needs 1201. Apply on a Supabase branch first and run 1202_proof.sql.

alter table public.invoices
  add column if not exists reported_paid_on date,
  add column if not exists reported_amount numeric(14,2),
  add column if not exists reported_reference text,
  add column if not exists reported_proof_path text,
  add column if not exists reported_at timestamptz,
  add column if not exists reported_by uuid;

create or replace function public.rks_portal_report_payment(p_invoice uuid, p_paid_on date, p_amount numeric, p_reference text, p_proof_path text default null)
returns void
language plpgsql security definer set search_path to 'public' as $function$
declare v_inv public.invoices%rowtype; v_role text;
begin
  if p_invoice not in (select x.id from public.rks_portal_invoices() x) then
    raise exception 'That invoice was not found.' using errcode = 'no_data_found';
  end if;
  select pa.portal_role into v_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id();
  -- Admin and Accounts report payments (1204 roles); before 1204 only a Viewer is turned away.
  if coalesce(v_role, 'Admin') not in ('Admin', 'Accounts', 'Booker') then
    raise exception 'Your login can view invoices but not report payments. Ask your company Admin.' using errcode = 'insufficient_privilege';
  end if;
  select * into v_inv from public.invoices where id = p_invoice;
  if v_inv.paid_at is not null then raise exception 'This invoice is already marked paid.' using errcode = 'restrict_violation'; end if;
  if p_paid_on is null or p_paid_on > current_date or p_paid_on < current_date - 365 then
    raise exception 'Enter the date you paid.' using errcode = 'check_violation';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount you paid.' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_reference, ''))) < 4 then
    raise exception 'Enter the UTR or cheque number.' using errcode = 'check_violation';
  end if;
  if p_proof_path is not null and p_proof_path not like v_inv.tenant_id::text || '/payment-proofs/' || p_invoice::text || '/%' then
    raise exception 'The proof file is not stored for this invoice.' using errcode = 'check_violation';
  end if;
  update public.invoices
     set reported_paid_on = p_paid_on, reported_amount = round(p_amount, 2), reported_reference = left(btrim(p_reference), 60),
         reported_proof_path = p_proof_path, reported_at = now(), reported_by = auth.uid()
   where id = p_invoice;
end $function$;
revoke all on function public.rks_portal_report_payment(uuid, date, numeric, text, text) from public, anon;
grant execute on function public.rks_portal_report_payment(uuid, date, numeric, text, text) to authenticated;

-- The invoice list also says when the customer has reported a payment. Same columns as 1201 plus reported_at.
drop function if exists public.rks_portal_invoices();
create or replace function public.rks_portal_invoices()
returns table (id uuid, invoice_no text, doc_kind text, booking_ref text, invoice_date date, due_date date, currency text,
               amount numeric, paid_at timestamptz, has_pdf boolean, reported_at timestamptz)
language sql stable security definer set search_path to 'public' as $function$
  select i.id, coalesce(i.zoho_invoice_number, i.invoice_no), i.doc_kind, s.ref, i.invoice_date, i.due_date, i.currency,
         coalesce(i.grand_total, i.total_inr), i.paid_at, i.pdf_path is not null, i.reported_at
    from public.invoices i
    left join public.ff_shipments s on s.id = i.ff_shipment_id
   where public.rks_portal_party() is not null
     and i.tenant_id = public.auth_tenant_id()
     and i.type = 'AR'
     and i.party_id = public.rks_portal_party()
     and i.published_to_portal
     and i.cancelled_at is null and i.deleted_at is null
   order by i.invoice_date desc
$function$;
revoke all on function public.rks_portal_invoices() from public, anon;
grant execute on function public.rks_portal_invoices() to authenticated;
