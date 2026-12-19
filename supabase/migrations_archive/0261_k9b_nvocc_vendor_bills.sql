-- 0261: K9b purchase invoices (vendor bills) on NVOCC bookings (Kinetic). NOT APPLIED: waits for Ameya's own yes.
-- Applied (when approved) through execute_sql as one begin; ... commit; transaction, because apply_migration crashes the connector.
-- A purchase invoice used to hang only on a Freight FWD shipment. It can now hang on an NVOCC booking instead:
--   * vendor_bills.booking_id (new, nullable); ff_shipment_id becomes nullable; exactly one of the two is set (every existing row has ff_shipment_id).
--   * submit_nvocc_purchase_invoice / nvocc_purchase_invoice_status / payables_list_nvocc are NEW functions that mirror the Freight FWD ones.
--   * Approve / reject (decide_purchase_invoice), edit, replace upload and record payment are the existing functions: they work on a bill id and need no change.
--   * Numbers: KLPI + year code + 6 digits, own series 'kl_pi' (per company, like every series).
-- No existing function, policy or Freight FWD / RKS row is changed. The one shared change is the wider audit action list below (it also lets the
-- existing Freight FWD purchase invoice screen save, which it could not before).

-- The audit log only accepts a fixed list of action names. The purchase invoice functions (Freight FWD ones too) log PURCHASE_INVOICE_* names that
-- were never on the list, so they fail on live (0 purchase invoices exist). The five names are added: this only allows more values.
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action = any (array['INSERT','UPDATE','DELETE','BL_SIGNED','SIGNING_PIN_SET','SIGNING_PIN_FAILED','SIGNING_LOCKED_OUT','DOCUMENT_DOWNLOADED','VIEW_AS','ZOHO_CONNECTED','ZOHO_DISCONNECTED','BIN_RESTORED','BIN_PURGED','PERIOD_CLOSED','PERIOD_REOPENED','MONTHLY_EXPORT','BOOKING_UNLOCKED','BOOKING_RELOCKED','BOOKING_EDITED_AFTER_CLOSE','BOOKING_CLOSED','BOOKING_REOPENED','BOOKING_RECLOSED','CONTAINER_DATE_STEP_NOT_TICKED','PURCHASE_INVOICE_SUBMITTED','PURCHASE_INVOICE_APPROVED','PURCHASE_INVOICE_REJECTED','PURCHASE_INVOICE_PAYMENT','PURCHASE_INVOICE_EDITED']));

alter table public.vendor_bills alter column ff_shipment_id drop not null;
alter table public.vendor_bills add column if not exists booking_id uuid references public.bookings(id);
alter table public.vendor_bills drop constraint if exists vendor_bills_one_parent;
alter table public.vendor_bills add constraint vendor_bills_one_parent check ((ff_shipment_id is null) <> (booking_id is null));
create index if not exists vendor_bills_booking_id_idx on public.vendor_bills (booking_id) where booking_id is not null;

create or replace function public.submit_nvocc_purchase_invoice(p_booking uuid, p_vendor text, p_vendor_agent uuid, p_lines jsonb, p_path text)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare s public.bookings%rowtype; v_id uuid; v_n int; v_no text; v_fy text := public.fy_code(); ln jsonb; i int := 0; v_tot numeric := 0; v_cur text; v_me text;
begin
  if public.auth_role() not in ('admin','ops','documentation','finance') then raise exception 'Your role cannot enter a purchase invoice.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_path), '') = '' then raise exception 'Upload the vendor invoice (PDF or image) first.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_vendor), '') = '' then raise exception 'Choose the vendor.' using errcode = 'restrict_violation'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one line.' using errcode = 'restrict_violation'; end if;
  v_n := public.next_document_number('kl_pi', v_fy);
  v_no := 'KLPI' || v_fy || lpad(v_n::text, 6, '0');
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.vendor_bills (tenant_id, ff_shipment_id, booking_id, vendor_line_id, vendor_name, vendor_agent_id, bill_no, bill_date, amount, currency, fx_rate, amount_inr, status, purchase, upload_path, submitted_by, created_by)
  values (s.tenant_id, null, p_booking, null, trim(p_vendor), p_vendor_agent, v_no, current_date, 0, 'INR', 1, 0, 'Waiting', true, p_path, auth.uid(), coalesce(v_me, 'Staff'))
  returning id into v_id;
  for ln in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    v_cur := coalesce(nullif(ln ->> 'currency', ''), 'INR');
    if v_cur not in ('INR','USD') then raise exception 'Line %: currency must be INR or USD.', i using errcode = 'restrict_violation'; end if;
    if coalesce(nullif(ln ->> 'amount', '')::numeric, 0) <= 0 then raise exception 'Line %: enter the amount.', i using errcode = 'restrict_violation'; end if;
    insert into public.vendor_bill_lines (tenant_id, bill_id, line_no, item_id, item_name, narration, amount, currency)
    values (s.tenant_id, v_id, i, nullif(ln ->> 'item_id', '')::uuid, coalesce(nullif(trim(ln ->> 'item_name'), ''), 'Item'), nullif(trim(ln ->> 'narration'), ''), (ln ->> 'amount')::numeric, v_cur);
    v_tot := v_tot + (ln ->> 'amount')::numeric;
  end loop;
  update public.vendor_bills set amount = v_tot, currency = case when exists (select 1 from public.vendor_bill_lines where bill_id = v_id and currency = 'USD') then 'USD' else 'INR' end where id = v_id;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'vendor_bill_variance', v_id::text, s.booking_ref, 'Purchase invoice ' || v_no || ' for ' || s.booking_ref || ' · ' || trim(p_vendor), coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('vendorBillId', v_id, 'purchaseInvoice', true));
  perform public.audit_event('PURCHASE_INVOICE_SUBMITTED', 'vendor_bills', v_id, jsonb_build_object('pi_no', v_no, 'booking', p_booking));
  return v_id;
end $function$;
grant execute on function public.submit_nvocc_purchase_invoice(uuid, text, uuid, jsonb, text) to authenticated;

-- what staff may see of a booking's purchase invoices: number, vendor and status, never the amounts
create or replace function public.nvocc_purchase_invoice_status(p_booking uuid)
returns table(id uuid, pi_no text, vendor_name text, status text, reject_reason text, created_at timestamptz)
language sql stable security definer set search_path to 'public' as $function$
  select b.id, b.bill_no, b.vendor_name,
         case b.status when 'Waiting' then 'Waiting for Admin approval' when 'Rejected' then 'Rejected' when 'Paid' then 'Paid' else 'Approved' end,
         b.reject_reason, b.created_at
    from public.vendor_bills b
   where b.purchase and b.booking_id = p_booking and b.tenant_id = public.auth_tenant_id() and public.can_read_ff()
   order by b.created_at
$function$;
grant execute on function public.nvocc_purchase_invoice_status(uuid) to authenticated;

-- Payables for NVOCC bookings (same shape as payables_list, with the booking id); Admin and Accounts only, test bookings left out
create or replace function public.payables_list_nvocc()
returns table(id uuid, pi_no text, vendor_name text, vendor_invoice_no text, booking_ref text, booking_id uuid, due_date date, amount_inr numeric, paid_inr numeric, balance numeric, status text)
language sql stable security definer set search_path to 'public' as $function$
  select b.id, b.bill_no, b.vendor_name, b.vendor_invoice_no, k.booking_ref, b.booking_id, b.due_date, b.amount_inr, b.paid_inr, b.amount_inr - b.paid_inr, b.status
    from public.vendor_bills b join public.bookings k on k.id = b.booking_id
   where b.purchase and b.status in ('Approved','Part paid') and b.tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','finance')
     and not coalesce(k.is_test, false)
   order by coalesce(b.due_date, b.bill_date), b.bill_no
$function$;
grant execute on function public.payables_list_nvocc() to authenticated;
