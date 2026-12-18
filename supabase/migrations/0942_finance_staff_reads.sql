-- 0942 — The plain Finance reads, for a staff member an Admin has ticked (0940 / 0941). Apply after 0941.
-- Some Finance tables are read straight from the table today (invoices, vendor bills, booking names). Those tables keep their own
-- rules (vendor bills are Admin only on RKS since 0833), so a ticked staff member would see empty lists. These three functions
-- give the same rows the Admin screen reads, for the open company only, after the same Finance gate (fin_gate) as 0941:
--   fin_ar_docs(mode, from, to, booking)    sales documents: 'open' (Receivables), 'overdue' (Home, Cash and collections),
--                                           'proforma' (Sales: billed on proforma), 'booking' (one booking's money)
--   fin_bill_docs(mode, from, to, booking)  vendor bills: 'open' (Payables), 'period' (Purchases), 'booking' (one booking's money),
--                                           'all' (Bills not yet matched in Zoho, when the profit engine is missing)
--   fin_booking_lite(ids)                   booking names behind a figure (named columns, no amounts beyond what Finance shows)
-- Admin screens keep reading the tables as before. Nothing is written.

create or replace function public.fin_ar_docs(p_mode text, p_from date, p_to date, p_booking uuid default null)
returns table (id uuid, invoice_no text, erp_ref text, zoho_invoice_number text, doc_kind text, party_name text, invoice_date text, due_date text,
               currency text, grand_total numeric, total_inr numeric, status text, zoho_status text, paid_at text, ff_shipment_id uuid)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  perform public.fin_gate(case p_mode
    when 'open' then array['fin.receivables.view']
    when 'overdue' then array['fin.home.view', 'fin.rep.cash_collections.view']
    when 'proforma' then array['fin.sales.view']
    when 'booking' then array['fin.drill.view']
    else null end);
  if p_mode not in ('open', 'overdue', 'proforma', 'booking') then raise exception 'Unknown list.' using errcode = 'invalid_parameter_value'; end if;
  if not (public.is_company_admin(v_ten) or public.fin_staff_tenant(v_ten)) then
    raise exception 'Finance is for Admins only.' using errcode = 'insufficient_privilege';
  end if;
  return query
  select i.id, i.invoice_no::text, i.erp_ref::text, i.zoho_invoice_number::text, i.doc_kind::text, i.party_name::text, i.invoice_date::text, i.due_date::text,
         i.currency::text, i.grand_total::numeric, i.total_inr::numeric, i.status::text, i.zoho_status::text, i.paid_at::text, i.ff_shipment_id
    from public.invoices i
   where i.tenant_id = v_ten and i.type = 'AR' and i.deleted_at is null
     and case p_mode
       when 'open' then i.doc_kind in ('Tax Invoice', 'Debit Note') and i.locked_at is not null and i.cancelled_at is null and i.is_test = false
                        and i.paid_at is null and i.status not in ('Cancelled', 'Void', 'Paid') and i.invoice_date >= p_from and i.invoice_date <= p_to
       when 'overdue' then i.doc_kind in ('Tax Invoice', 'Debit Note') and i.locked_at is not null and i.cancelled_at is null and i.is_test = false
                        and i.due_date < p_from and (i.paid_at is null or i.paid_at > p_from) and i.status not in ('Cancelled', 'Void')
       when 'proforma' then i.doc_kind = 'Proforma' and i.cancelled_at is null and i.is_test = false and i.invoice_date >= p_from and i.invoice_date <= p_to
       else i.ff_shipment_id = p_booking
     end
   order by case when p_mode in ('open', 'overdue') then i.due_date end, case when p_mode = 'proforma' then i.invoice_date end desc, i.invoice_date, i.id;
end $$;

create or replace function public.fin_bill_docs(p_mode text, p_from date, p_to date, p_booking uuid default null)
returns table (id uuid, bill_no text, vendor_name text, bill_date text, currency text, amount numeric, status text, ff_shipment_id uuid,
               booking_ref text, zoho_bill_id text, zoho_bill_number text, zoho_status text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  perform public.fin_gate(case p_mode
    when 'open' then array['fin.payables.view']
    when 'period' then array['fin.purchases.view']
    when 'booking' then array['fin.drill.view']
    when 'all' then array['fin.unmatched_bills.view']
    else null end);
  if p_mode not in ('open', 'period', 'booking', 'all') then raise exception 'Unknown list.' using errcode = 'invalid_parameter_value'; end if;
  if not (public.is_company_admin(v_ten) or public.fin_staff_tenant(v_ten)) then
    raise exception 'Finance is for Admins only.' using errcode = 'insufficient_privilege';
  end if;
  return query
  select b.id, b.bill_no::text, b.vendor_name::text, b.bill_date::text, b.currency::text, b.amount::numeric, b.status::text, b.ff_shipment_id,
         s.ref::text, z.zoho_bill_id::text, z.zoho_bill_number::text, z.zoho_status::text
    from public.vendor_bills b
    left join public.ff_shipments s on s.id = b.ff_shipment_id
    left join public.zoho_bills z on z.bill_id = b.id
   where b.tenant_id = v_ten
     and case p_mode
       when 'open' then b.status in ('Entered', 'Matched', 'Variance')
       when 'period' then b.status <> 'Rejected' and b.bill_date >= p_from and b.bill_date <= p_to
       when 'booking' then b.ff_shipment_id = p_booking
       else b.status <> 'Rejected'
     end
   order by b.bill_date desc, b.id;
end $$;

create or replace function public.fin_booking_lite(p_ids uuid[])
returns table (id uuid, ref text, customer_name text, booking_type text, mode text, origin text, port_of_loading text, destination text,
               agent_name text, workflow_status text, etd text, pol_etd text, created_at text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  perform public.fin_gate(array['fin.drill.view']);
  if not (public.is_company_admin(v_ten) or public.fin_staff_tenant(v_ten)) then
    raise exception 'Finance is for Admins only.' using errcode = 'insufficient_privilege';
  end if;
  return query
  select s.id, s.ref::text, s.customer_name::text, s.booking_type::text, s.mode::text, s.origin::text, s.port_of_loading::text, s.destination::text,
         s.agent_name::text, s.workflow_status::text, s.etd::text, s.pol_etd::text, s.created_at::text
    from public.ff_shipments s
   where s.tenant_id = v_ten and s.id = any(coalesce(p_ids, '{}'::uuid[]))
   order by s.created_at desc;
end $$;

revoke all on function public.fin_ar_docs(text, date, date, uuid) from public, anon;
revoke all on function public.fin_bill_docs(text, date, date, uuid) from public, anon;
revoke all on function public.fin_booking_lite(uuid[]) from public, anon;
grant execute on function public.fin_ar_docs(text, date, date, uuid) to authenticated;
grant execute on function public.fin_bill_docs(text, date, date, uuid) to authenticated;
grant execute on function public.fin_booking_lite(uuid[]) to authenticated;

