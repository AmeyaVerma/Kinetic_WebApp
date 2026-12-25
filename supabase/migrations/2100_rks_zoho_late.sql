-- 2100 · RKS Finance: invoices and purchases not booked in Zoho on time (Ameya, 19 Dec: "in finance, add a warning card showing no.
-- invoices and purchases not booked in zoho within 15 days or in the same month, also, when we click on the card the invoice details
-- show up").
--
-- fin_zoho_late() lists, for the RKS company open at the top:
--   side 'invoice'  : every issued ERP Tax Invoice, Debit Note or Credit Note that is not in Zoho yet, or is in Zoho only as a draft.
--   side 'purchase' : every booking that has an issued Tax Invoice but no purchase bill booked in Zoho against it (a Zoho bill matched
--                     to the booking by its Order Number or linked by a person, not void or draft; or an ERP vendor bill saved in Zoho).
--                     Purchase bills go straight to Zoho (19 Dec), so the booking is the only place the ERP knows a purchase is owed.
-- The deadline is 15 days after the document date or the last day of that month, whichever comes first (a document dated the 20th
-- is due in Zoho by the 31st; one dated the 3rd by the 18th). For a booking it runs from its first Tax Invoice. state = 'late' once the
-- deadline has passed (India time), else 'due'.
--
-- Who sees what: invoices need the Sales register box (fin.sales_register.view), purchases the Purchases box (fin.purchases.view);
-- an Admin sees both. Document totals only, as on the Sales register; no sell rate, cost, GP or margin. Nothing is written.
-- Undo: 2100_undo.sql.

create or replace function public.fin_zoho_late()
returns table (side text, doc_id text, number text, doc_kind text, party text, doc_date date, deadline date, days_late int, state text,
               booking_ref text, ff_shipment_id uuid, currency text, total numeric, total_inr numeric, note text)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare
  v_t uuid := public.auth_tenant_id();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_inv boolean := false;
  v_buy boolean := false;
begin
  begin perform public.fin_gate(array['fin.sales_register.view']); v_inv := true; exception when insufficient_privilege then v_inv := false; end;
  begin perform public.fin_gate(array['fin.purchases.view']); v_buy := true; exception when insufficient_privilege then v_buy := false; end;
  if not (v_inv or v_buy) then
    raise exception 'You do not have access to this part of Finance. Ask an Admin to tick it in Detailed access.' using errcode = 'insufficient_privilege';
  end if;
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'This Finance list is for RKS.' using errcode = 'insufficient_privilege'; end if;

  return query
  with issued as (
    select i.* from public.invoices i
     where i.tenant_id = v_t and i.type = 'AR' and i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note')
       and public.fin_doc_issued(i.locked_at, i.made_in_erp, i.zoho_status, i.status, i.deleted_at, i.cancelled_at, i.is_test)),
  inv as (
    select i.*, least(i.invoice_date + 15, (date_trunc('month', i.invoice_date) + interval '1 month - 1 day')::date) as dl,
           case when i.grand_total is not null and i.grand_total <> 0 and i.total_inr is not null then i.total_inr / i.grand_total
                else coalesce(nullif(i.fx_rate_used, 0), nullif(i.fx_rate, 0), 1) end as to_inr
      from issued i
     where v_inv and i.invoice_date is not null
       and (nullif(trim(i.zoho_invoice_id), '') is null or lower(coalesce(i.zoho_status, '')) = 'draft')),
  billed as (
    select i.ff_shipment_id as bid, min(i.invoice_date) as first_inv,
           string_agg(coalesce(nullif(i.erp_ref, ''), i.invoice_no), ', ' order by i.invoice_date, i.invoice_no) as nos
      from issued i
     where v_buy and i.doc_kind = 'Tax Invoice' and i.ff_shipment_id is not null and i.invoice_date is not null
     group by i.ff_shipment_id),
  buy as (
    select s.id, s.ref, s.customer_name, b.first_inv, b.nos,
           least(b.first_inv + 15, (date_trunc('month', b.first_inv) + interval '1 month - 1 day')::date) as dl
      from billed b
      join public.ff_shipments s on s.id = b.bid and s.tenant_id = v_t and s.deleted_at is null and not coalesce(s.is_test, false)
     where not exists (select 1 from public.zoho_books_docs z
                        where z.tenant_id = v_t and z.kind = 'bill' and z.ff_shipment_id = s.id and z.removed_at is null
                          and z.match_state in ('auto', 'picked') and z.status not in ('void', 'draft'))
       and not exists (select 1 from public.vendor_bills v
                        where v.tenant_id = v_t and v.ff_shipment_id = s.id and coalesce(v.status, '') <> 'Rejected' and public.fin_bill_matched(v.id)))
  select 'invoice'::text, inv.id::text, coalesce(nullif(inv.erp_ref, ''), inv.invoice_no)::text, inv.doc_kind::text,
         coalesce(inv.party_name, '')::text, inv.invoice_date, inv.dl, greatest(v_today - inv.dl, 0)::int,
         (case when v_today > inv.dl then 'late' else 'due' end)::text,
         s.ref::text, inv.ff_shipment_id, coalesce(inv.currency, 'INR')::text,
         round((case when inv.doc_kind = 'Credit Note' then -1 else 1 end) * coalesce(inv.grand_total, inv.total_inr, 0), 2),
         round((case when inv.doc_kind = 'Credit Note' then -1 else 1 end) * coalesce(inv.grand_total, inv.total_inr, 0) * inv.to_inr, 2),
         (case when nullif(trim(inv.zoho_invoice_id), '') is not null then 'In Zoho as a draft, not approved there yet'
               when nullif(trim(inv.zoho_last_error), '') is not null then 'Sending to Zoho failed: ' || left(inv.zoho_last_error, 140)
               when coalesce(inv.zoho_push_attempts, 0) > 0 then 'Sending to Zoho was tried ' || inv.zoho_push_attempts || ' time(s)'
               else 'Not sent to Zoho yet' end)::text
    from inv left join public.ff_shipments s on s.id = inv.ff_shipment_id and s.tenant_id = v_t
  union all
  select 'purchase'::text, buy.id::text, buy.ref::text, 'Booking'::text, coalesce(buy.customer_name, '')::text, buy.first_inv, buy.dl,
         greatest(v_today - buy.dl, 0)::int, (case when v_today > buy.dl then 'late' else 'due' end)::text,
         buy.ref::text, buy.id, null::text, null::numeric, null::numeric,
         ('No purchase bill in Zoho for this booking. Invoiced on ' || buy.nos)::text
    from buy
   order by 8 desc, 7, 3;
end $$;
revoke all on function public.fin_zoho_late() from public, anon;
grant execute on function public.fin_zoho_late() to authenticated;
