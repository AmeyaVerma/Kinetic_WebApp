-- Undo of 3360_owed_and_profit.sql
CREATE OR REPLACE FUNCTION public.md_company_report()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_out jsonb;
begin
  if v_t is null or not public.is_admin() then raise exception 'The Company report is for Admins.' using errcode = 'insufficient_privilege'; end if;
  select jsonb_build_object(
   'bookings', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'ref', s.ref, 'type', s.booking_type, 'customer', s.customer_name, 'shipper', s.shipper, 'consignee', s.consignee, 'line', s.line_name, 'line_no', nullif(trim(s.line_booking_no), ''),
       'pol', s.port_of_loading, 'pod', s.destination, 'fpod', nullif(trim(s.fpod), ''), 'inland', public.ff_fpod_differs(s.fpod, s.destination) and s.fpod_port_id is distinct from s.destination_port_id, 'cfs', nullif(trim(s.cfs_name), ''), 'cha', s.cha_name,
       'vessel', nullif(concat_ws(' ', s.vessel_name, s.voyage_no), ''), 'hbl', s.hbl_no, 'mbl', s.mbl_no, 'etd', public.rks_ist_date(coalesce(s.pol_etd, s.etd)), 'eta', public.rks_ist_date(coalesce(s.pod_eta, s.eta)), 'fpod_eta', s.fpod_eta,
       'n', greatest(coalesce(nullif(substring(s.number_of_containers from '^\s*(\d+)'), '')::int, 0), (select count(*) from public.ff_containers c where c.ff_shipment_id = s.id)), 'size', s.size_of_container, 'mbl_t', s.mbl_freight_terms, 'hbl_t', s.hbl_freight_terms,
       'rates', (select coalesce(jsonb_agg(jsonb_build_object('t', a.container_type, 'cur', a.currency, 'buy', nullif(a.buy_rate, 0), 'sell', nullif(a.sell_rate, 0), 'line', nullif(a.line_paid_rate, 0))), '[]') from public.ff_agent_rates a where a.ff_shipment_id = s.id),
       'hold', coalesce(s.on_hold, false), 'closed', coalesce(s.lc_closed, false) or s.closed_at is not null, 'closed_on', (s.closed_at at time zone 'Asia/Kolkata')::date, 'created', (s.created_at at time zone 'Asia/Kolkata')::date, 'do_valid', s.do_valid_upto, 'actual', s.dsr_actual_arrival,
       't', (select coalesce(jsonb_object_agg(x.code, x.d), '{}') from (select st.code, max(coalesce(k.done_on, (k.ticked_at at time zone 'Asia/Kolkata')::date)) d from public.ff_lifecycle_ticks k join public.lifecycle_steps st on st.id = k.step_id
              where k.ff_shipment_id = s.id and k.unticked_at is null and not coalesce(k.skipped, false)
                and st.code in ('imp_on_board', 'exp_sailed', 'imp_discharged', 'imp_fpod_arrived', 'exp_arrived_fpod', 'imp_obl_received', 'imp_do_received', 'imp_do_release_cha', 'imp_agent_hold', 'imp_empty_drop', 'exp_bl_released', 'exp_cust_bl_released', 'imp_port_out') group by 1) x),
       'boxes', (select coalesce(jsonb_agg(jsonb_build_object('s', c.size_type, 'dis', c.discharged_on, 'out', c.port_out_on, 'cin', c.cfs_in_on, 'fin', c.fpod_in_on, 'fout', c.fpod_out_on, 'drop', c.empty_dropoff_on, 'sail', c.sailed_on)), '[]') from public.ff_containers c where c.ff_shipment_id = s.id)) order by s.ref)
     from public.ff_shipments s where s.tenant_id = v_t and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled' and s.booking_type in ('Import', 'Export')), '[]'::jsonb),
   'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'ff', i.ff_shipment_id, 'no', coalesce(i.erp_ref, i.invoice_no), 'kind', i.doc_kind, 'party', i.party_name, 'date', i.invoice_date, 'due', i.due_date, 'cur', coalesce(i.currency, 'INR'), 'total', coalesce(i.grand_total, i.total_inr),
       'inr', i.total_inr, 'net', round(i.total_inr * i.subtotal / nullif(coalesce(i.grand_total, i.total_inr), 0), 2),
       'fr', (select coalesce(sum(l.inr_amount), 0) from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* '(ocean|sea) freight'), 'frg', (select coalesce(sum(l.line_total), 0) from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* '(ocean|sea) freight'), 'got', g.got, 'got_on', g.d, 'paid', i.paid_at is not null or i.status = 'Paid', 'status', i.status, 'zoho', i.zoho_invoice_id is not null, 'zbal', z.balance * coalesce(z.exchange_rate, 1), 'zst', z.status,
       'bank', exists (select 1 from public.bank_txn_links b where b.invoice_id = i.id and b.removed_at is null), 'buys', (select count(*) from public.sales_purchase_links l where l.invoice_id = i.id)))
     from public.invoices i cross join lateral (select coalesce(sum(r.amount + coalesce(r.tds_amount, 0) + coalesce(r.round_off, 0)), 0) got, max(r.received_on) d from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null) g
     left join public.zoho_books_docs z on z.tenant_id = v_t and z.kind = 'invoice' and z.zoho_id = i.zoho_invoice_id and z.removed_at is null
     where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and not coalesce(i.is_test, false) and i.doc_kind in ('Proforma', 'Tax Invoice', 'Debit Note')), '[]'::jsonb),
   'zinv', coalesce((select jsonb_agg(jsonb_build_object('id', z.zoho_id, 'no', z.number, 'ref', z.reference, 'party', z.party_name, 'date', z.doc_date, 'due', z.due_date, 'cur', z.currency, 'bal', z.balance, 'inr', round(z.balance * coalesce(z.exchange_rate, 1))))
     from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'invoice' and z.removed_at is null and z.balance > 0.005 and z.status not in ('void', 'draft') and not exists (select 1 from public.invoices i where i.tenant_id = v_t and i.zoho_invoice_id = z.zoho_id)), '[]'::jsonb),
   'zbills', coalesce((select jsonb_agg(jsonb_build_object('id', z.zoho_id, 'no', z.number, 'ref', z.reference, 'party', z.party_name, 'date', z.doc_date, 'due', z.due_date, 'cur', z.currency, 'bal', z.balance, 'inr', round(z.balance * coalesce(z.exchange_rate, 1)), 'ff', z.ff_shipment_id))
     from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.removed_at is null and z.balance > 0.005 and z.status not in ('void', 'draft')), '[]'::jsonb),
   'fx', (select rate_inr from public.fx_rates where tenant_id = v_t and currency = 'USD' order by rate_date desc limit 1),
   'bkbills', coalesce((select jsonb_agg(jsonb_build_object('id', z.zoho_id, 'ff', z.ff_shipment_id, 'no', z.number, 'status', z.status, 'inr', round(z.total * coalesce(z.exchange_rate, 1)), 'bal', round(z.balance * coalesce(z.exchange_rate, 1)), 'net', round(z.sub_total * coalesce(z.exchange_rate, 1), 2), 'txt', z.match_text, 'date', z.doc_date))
     from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.removed_at is null and z.status not in ('void', 'draft') and z.ff_shipment_id is not null), '[]'::jsonb),
   'buys', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'ff', d.ff_shipment_id, 'kind', d.kind, 'vendor', d.vendor, 'no', d.vendor_invoice_no, 'file', d.file_name, 'at', (d.created_at at time zone 'Asia/Kolkata')::date, 'bill', d.zoho_bill_id,
       'sales', (select count(*) from public.sales_purchase_links l join public.invoices i on i.id = l.invoice_id where l.doc_id = d.id and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')),
       'paid', exists (select 1 from public.bank_txn_links b where b.purchase_doc_id = d.id and b.removed_at is null),
       -- the Zoho bill it is, linked or not: its number is the uploaded invoice's number or stands in the file name
       'zb', (select jsonb_build_object('id', z.zoho_id, 'no', z.number, 'status', z.status, 'inr', round(z.total * coalesce(z.exchange_rate, 1)), 'bal', round(z.balance * coalesce(z.exchange_rate, 1)), 'net', round(z.sub_total * coalesce(z.exchange_rate, 1), 2), 'txt', z.match_text, 'date', z.doc_date) from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.removed_at is null and z.status not in ('void', 'draft')
              and (z.zoho_id = d.zoho_bill_id or length(regexp_replace(coalesce(z.number, ''), '[^A-Za-z0-9]', '', 'g')) >= 8 and strpos(upper(regexp_replace(concat_ws('|', d.vendor_invoice_no, d.file_name), '[^A-Za-z0-9|]', '', 'g')), upper(regexp_replace(z.number, '[^A-Za-z0-9]', '', 'g'))) > 0)
              order by (z.zoho_id = d.zoho_bill_id) desc nulls last limit 1),
       -- 3050: what the uploaded invoice itself says, used until its Zoho bill is in
       'rd', case when d.inv_total > 0 then (select jsonb_build_object('id', d.id, 'no', coalesce(d.vendor_invoice_no, d.file_name), 'status', 'uploaded', 'inr', round(d.inv_total * q.fx), 'bal', greatest(0, round(d.inv_total * q.fx - (select coalesce(sum(b.amount), 0) from public.bank_txn_links b where b.purchase_doc_id = d.id and b.removed_at is null))),
              'net', round(coalesce(d.inv_taxable, d.inv_total - coalesce(d.inv_gst, 0)) * q.fx, 2), 'txt', d.inv_read ->> 'text', 'date', d.inv_date, 'due', d.inv_due)
            from (select case coalesce(d.inv_currency, 'INR') when 'INR' then 1 else (select r.rate_inr from public.fx_rates r where r.tenant_id = v_t and r.currency = d.inv_currency order by r.rate_date desc limit 1) end fx) q where q.fx is not null) end))
     from public.sales_purchase_docs d where d.tenant_id = v_t and d.removed_at is null and d.confirmed_at is not null), '[]'::jsonb))
  into v_out;
  return v_out;
end $function$
;

drop function if exists public.rks_booking_profit(uuid);
drop function if exists public.rks_customers_owe(boolean);
drop function if exists public._rks_profit(uuid);
drop function if exists public._rks_rate_inr(uuid,integer,numeric,text);
drop function if exists public._box_key(text);
drop function if exists public._rks_sales_docs(uuid);
drop function if exists public._rks_line_bills(uuid);
drop function if exists public._purchase_copies(uuid);
drop function if exists public._purchase_same(text,text,bigint,text,text,text,bigint,text);
drop function if exists public._purchase_read_bill(public.sales_purchase_docs);
drop function if exists public._purchase_zoho_bill(public.sales_purchase_docs);
drop function if exists public._rks_owed(uuid);
drop function if exists public._rks_sister(text);
