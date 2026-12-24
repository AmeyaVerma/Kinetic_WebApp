-- 3304 (F58, F69, F138).
-- F58: one invoice number is never listed twice in the Sales register and Receivables: the Zoho copy is left out when the ERP has the same number, linked or not.
-- F69: the round-off of 3302 counts as settled in the lists that add payments up themselves.
-- F138: zoho_open_but_paid lists the invoices Paid here with money still open in Zoho, with that amount, largest first, from one rupee up. The nightly message
--       now opens Finance, where the list is (it named a check on Home that does not exist).

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.fin_staff_ar(text,date,date)', $a$and i.zoho_invoice_id = d.zoho_id and i.deleted_at is null)$a$, $b$and i.deleted_at is null and (i.zoho_invoice_id = d.zoho_id
                         or (i.type = 'AR' and i.locked_at is not null and coalesce(i.status, '') not in ('Cancelled', 'Void') and trim(d.number) <> '' and upper(trim(d.number)) = upper(trim(coalesce(nullif(i.erp_ref, ''), i.invoice_no))))))$b$],
    array['public.fin_staff_ar(text,date,date)', $a$coalesce(sum(x.tds_amount), 0) as tds$a$, $b$coalesce(sum(x.tds_amount), 0) as tds, coalesce(sum(x.round_off), 0) as ro$b$],
    array['public.fin_staff_ar(text,date,date)', $a$coalesce(rc.tds, 0) as tdsv,$a$, $b$coalesce(rc.tds, 0) as tdsv, coalesce(rc.ro, 0) as ro,$b$],
    array['public.fin_staff_ar(text,date,date)', $a$greatest(round(e.tot - e.cash - e.tdsv, 2), 0)$a$, $b$greatest(round(e.tot - e.cash - e.tdsv - e.ro, 2), 0)$b$],
    array['public.rks_invoice_report(boolean)', $a$coalesce(sum(x.tds_amount), 0) as tds$a$, $b$coalesce(sum(x.tds_amount), 0) as tds, coalesce(sum(x.round_off), 0) as ro$b$],
    array['public.rks_invoice_report(boolean)', $a$coalesce(r.cash, 0) - coalesce(r.tds, 0), 2)$a$, $b$coalesce(r.cash, 0) - coalesce(r.tds, 0) - coalesce(r.ro, 0), 2)$b$],
    array['public._fin_core_fin_open_receivables(text,date)', $a$sum(r.amount + coalesce(r.tds_amount, 0))$a$, $b$sum(r.amount + coalesce(r.tds_amount, 0) + coalesce(r.round_off, 0))$b$],
    array['public.zoho_ingest_check(uuid,jsonb,text,text)', $a$do not match Zoho. Open the Zoho check on the Home page.', '/')$a$, $b$do not match Zoho. The list is on the Finance page.', '/finance')$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3304: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

create or replace function public.zoho_open_but_paid()
returns table (invoice_id uuid, number text, party text, invoice_date date, total numeric, currency text, paid_on date, payment_ref text, zoho_status text, zoho_open numeric, zoho_open_inr numeric, booking_ref text, read_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public._rks_tenant(v_t) or not public.acc_gate('acc.zoho.view', false) then raise exception 'You do not have access to the Zoho list.' using errcode = 'insufficient_privilege'; end if;
  return query
  select i.id, coalesce(nullif(i.erp_ref, ''), i.invoice_no)::text, coalesce(i.party_name, '')::text, i.invoice_date, coalesce(i.grand_total, i.total_inr, 0), coalesce(nullif(i.currency, ''), 'INR')::text,
         r.on_, r.refs, d.status::text, d.balance, round(d.balance * coalesce(nullif(d.exchange_rate, 0), 1), 2), s.ref::text, d.changed_at
    from public.invoices i
    join public.zoho_books_docs d on d.tenant_id = v_t and d.kind = 'invoice' and d.removed_at is null and d.status not in ('void', 'draft', 'paid') and d.balance >= 1
     and (d.zoho_id = i.zoho_invoice_id or (i.zoho_invoice_id is null and upper(trim(d.number)) = upper(trim(i.erp_ref))))
    left join public.ff_shipments s on s.id = i.ff_shipment_id
    left join lateral (select max(x.received_on) on_, string_agg(distinct nullif(trim(x.reference), ''), ', ') refs from public.invoice_receipts x where x.invoice_id = i.id and x.voided_at is null) r on true
   where i.tenant_id = v_t and i.type = 'AR' and i.doc_kind in ('Tax Invoice', 'Debit Note') and i.deleted_at is null and not coalesce(i.is_test, false)
     and (i.status = 'Paid' or (r.on_ is not null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and public._invoice_balance(i.id) <= 0.005))
   order by 11 desc, 2;
end $$;
revoke all on function public.zoho_open_but_paid() from public, anon;
grant execute on function public.zoho_open_but_paid() to authenticated;
