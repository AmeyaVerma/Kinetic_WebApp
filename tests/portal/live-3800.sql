-- The live bodies (26 Dec 2026, after the ERP files) of the calls that 3800 and 3802 change besides those of live-3802.sql and live-notify.sql.
CREATE OR REPLACE FUNCTION public.rks_portal_report_payment(p_invoice uuid, p_paid_on date, p_amount numeric, p_reference text, p_proof_path text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.tg_portal_hbl_draft_sent()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f record;
begin
  if new.status <> 'Waiting' or (tg_op = 'UPDATE' and old.status = 'Waiting') then return new; end if;
  select x.ref, x.hbl_no, coalesce(x.booking_party_id, public.try_uuid(x.customer_id)) party into f from public.ff_shipments x where x.id = new.ff_shipment_id;
  if f.party is null then return new; end if;
  perform public.portal_notify_party(new.tenant_id, f.party, 'customer', 'hbl_draft',
    'HBL draft ready for ' || coalesce(f.ref, 'your shipment'),
    'Version ' || new.version || ' of the house BL draft for ' || coalesce(f.ref, 'your shipment') || ' is ready. Approve it or ask for a correction.',
    '/documents');
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.portal_send_reminders(p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i record; v_today date := coalesce(p_today, (now() at time zone 'Asia/Kolkata')::date); v_step text; v_link text; n int := 0; u record;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  for i in select x.* from public.invoices x
            where x.published_to_portal and x.paid_at is null and x.due_date is not null and x.party_id is not null
              and x.deleted_at is null and x.cancelled_at is null and coalesce(x.is_test, false) = false
              and coalesce(x.status, '') not in ('Cancelled', 'Void', 'Draft', 'Paid')
              and x.due_date <= v_today + 3 loop
    v_step := case when i.due_date < v_today then 'overdue' when i.due_date = v_today + 3 then 'soon' end;
    if v_step is null then continue; end if;
    v_link := '/invoices#' || i.id || '-' || v_step;
    for u in select pa.user_id from public.portal_accounts pa
              where pa.tenant_id = i.tenant_id and pa.kind = 'customer' and pa.party_id = i.party_id loop
      if exists (select 1 from public.notifications nn where nn.user_id = u.user_id and nn.type = 'invoice_due' and nn.link = v_link) then continue; end if;
      perform public.portal_notify(i.tenant_id, u.user_id, 'invoice_due',
        case v_step when 'soon' then 'Invoice ' else 'Overdue: invoice ' end || coalesce(i.zoho_invoice_id, i.invoice_no, ''),
        'Invoice ' || coalesce(i.zoho_invoice_id, i.invoice_no, '') || case v_step when 'soon' then ' is due on ' else ' was due on ' end
          || to_char(i.due_date, 'DD Mon YYYY') || '.',
        v_link);
      n := n + 1;
    end loop;
  end loop;
  return n;
end $function$
;

alter table public.invoices add column if not exists paid_amount numeric;
-- 3760: receipts, with what was paid in Zoho before receipts were kept here
create or replace function public.rks_portal_is_test_login() returns boolean language sql stable as $$ select false $$;
create or replace function public.portal_receipts() returns table(id uuid, invoice_no text, booking_ref text, received_on date, currency text, amount numeric, tds_amount numeric, mode text, reference text)
language sql stable security definer set search_path to 'public' as $$
  with inv as (select x.id, x.invoice_no, x.booking_ref, x.currency, x.doc_kind, x.paid_at, coalesce(i.paid_amount, i.grand_total) paid from public.rks_portal_invoices() x join public.invoices i on i.id = x.id),
       rc as (select r.* from public.invoice_receipts r join inv on inv.id = r.invoice_id where r.voided_at is null and (not coalesce(r.is_test, false) or public.rks_portal_is_test_login()))
  select rc.id, inv.invoice_no, inv.booking_ref, rc.received_on, rc.currency, rc.amount, rc.tds_amount, rc.mode, rc.reference from rc join inv on inv.id = rc.invoice_id
  union all -- paid in Zoho before receipts were kept here: the same rule as the statement
  select inv.id, inv.invoice_no, inv.booking_ref, inv.paid_at::date, inv.currency, inv.paid, 0, null, null from inv
   where inv.doc_kind = 'Tax Invoice' and inv.paid_at is not null and not exists (select 1 from rc where rc.invoice_id = inv.id)
  order by 4 desc $$;
revoke all on function public.portal_receipts() from public, anon; grant execute on function public.portal_receipts() to authenticated;
