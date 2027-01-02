-- 0297 Z6 Actual profit and the monthly pack (RKS). Read-only; nothing is written anywhere.
--  * profit_actual: per booking, sell (invoice lines less credit notes, in INR) minus cost. "Actual" cost = vendor bills already linked to Zoho (a Zoho bill exists);
--    bills not yet in Zoho are shown separately as "not yet in Zoho", so the figure never quietly mixes the two. Rejected bills are left out. Test and deleted bookings are left out.
--  * Grouping by customer, agent, lane and month is done on the screen from these rows, so every table adds up to the same total.
--  * monthly_pack: one month's bookings, receivables, payables, profit and SOA status in one JSON, for the branded PDF and Excel.
-- Same gate as the Gross profit report (rep.gp.view; Admin by default).
begin;

create or replace function public.profit_actual(p_from date default null, p_to date default null) returns table (
  ff_shipment_id uuid, ref text, booking_type text, customer text, agent text, origin text, destination text, month date,
  sell_inr numeric, cost_zoho_inr numeric, cost_pending_inr numeric, no_rate integer)
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public.is_rks_tenant(v_t) or not public.acc_gate('rep.gp.view', public.auth_role() = 'admin') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return query
  with sell as (
    select i.ff_shipment_id as fid,
      sum(s.sgn * case when l.currency = 'INR' then l.qty * l.rate when l.ex_rate > 1 then l.qty * l.rate * l.ex_rate else 0 end) as inr,
      count(*) filter (where l.currency <> 'INR' and coalesce(l.ex_rate, 0) <= 1)::int as nr,
      min(i.invoice_date) as first_inv
    from public.invoices i
    join public.invoice_lines l on l.invoice_id = i.id
    cross join lateral (select case i.doc_kind when 'Credit Note' then -1 when 'Tax Invoice' then 1 when 'Debit Note' then 1 else 0 end as sgn) s
    where i.tenant_id = v_t and i.deleted_at is null and i.ff_shipment_id is not null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and s.sgn <> 0
    group by i.ff_shipment_id),
  cost as (
    select b.ff_shipment_id as fid,
      sum(case when exists (select 1 from public.zoho_bills z where z.bill_id = b.id and z.zoho_bill_id is not null) then (case when b.currency = 'INR' then b.amount else b.amount_inr end) else 0 end) as zinr,
      sum(case when exists (select 1 from public.zoho_bills z where z.bill_id = b.id and z.zoho_bill_id is not null) then 0 else (case when b.currency = 'INR' then b.amount else b.amount_inr end) end) as pinr
    from public.vendor_bills b where b.tenant_id = v_t and b.status <> 'Rejected' group by b.ff_shipment_id)
  select f.id, f.ref, f.booking_type, f.customer_name, coalesce(nullif(trim(f.agent_name), ''), nullif(trim(f.origin_agent_name), '')),
         coalesce(f.origin, ''), coalesce(f.destination, ''), date_trunc('month', coalesce(s.first_inv, f.created_at::date))::date,
         coalesce(s.inr, 0), coalesce(c.zinr, 0), coalesce(c.pinr, 0), coalesce(s.nr, 0)
    from public.ff_shipments f left join sell s on s.fid = f.id left join cost c on c.fid = f.id
   where f.tenant_id = v_t and f.deleted_at is null and not f.is_test and (s.fid is not null or c.fid is not null)
     and (p_from is null or date_trunc('month', coalesce(s.first_inv, f.created_at::date))::date >= date_trunc('month', p_from)::date)
     and (p_to is null or date_trunc('month', coalesce(s.first_inv, f.created_at::date))::date <= date_trunc('month', p_to)::date)
   order by f.ref;
end $function$;

create or replace function public.monthly_pack(p_month date) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_m date := date_trunc('month', p_month)::date; v_next date := (date_trunc('month', p_month) + interval '1 month')::date; v_today date := (now() at time zone 'Asia/Kolkata')::date;
        v_book jsonb; v_rec jsonb; v_pay jsonb; v_prof jsonb; v_soa jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) or not public.acc_gate('rep.gp.view', public.auth_role() = 'admin') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select coalesce(jsonb_object_agg(t, n), '{}'::jsonb) into v_book from (select coalesce(booking_type, 'Other') t, count(*) n from public.ff_shipments
     where tenant_id = v_t and deleted_at is null and not is_test and created_at >= v_m and created_at < v_next group by 1) x;
  select jsonb_build_object('open_invoices', count(*), 'outstanding_inr', coalesce(sum(public._invoice_balance(id)), 0),
         'overdue_inr', coalesce(sum(public._invoice_balance(id)) filter (where due_date < v_today), 0), 'foreign_currency_open', count(*) filter (where coalesce(currency, 'INR') <> 'INR'))
    into v_rec from public.invoices where tenant_id = v_t and deleted_at is null and type = 'AR' and doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(status, '') not in ('Cancelled', 'Void', 'Draft', 'Paid')
      and invoice_date < v_next and public._invoice_balance(id) > 0.005 and coalesce(currency, 'INR') = 'INR';
  select jsonb_build_object('open_bills', count(*), 'outstanding_inr', coalesce(sum(case when currency = 'INR' then amount else amount_inr end - coalesce(paid_inr, 0)), 0))
    into v_pay from public.vendor_bills where tenant_id = v_t and status not in ('Rejected', 'Paid') and bill_date < v_next and paid_at is null;
  select jsonb_build_object('bookings', count(*), 'sell_inr', coalesce(sum(sell_inr), 0), 'cost_zoho_inr', coalesce(sum(cost_zoho_inr), 0), 'cost_pending_inr', coalesce(sum(cost_pending_inr), 0),
         'actual_profit_inr', coalesce(sum(sell_inr - cost_zoho_inr), 0), 'if_all_bills_inr', coalesce(sum(sell_inr - cost_zoho_inr - cost_pending_inr), 0), 'no_rate', coalesce(sum(no_rate), 0))
    into v_prof from public.profit_actual(v_m, v_m);
  select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) into v_soa from (select status, count(*) n from public.soa_months where tenant_id = v_t and month = v_m group by 1) x;
  return jsonb_build_object('month', v_m, 'bookings', v_book, 'receivables', v_rec, 'payables', v_pay, 'profit', v_prof, 'soa', v_soa);
end $function$;

revoke all on function public.profit_actual(date, date) from public, anon;
revoke all on function public.monthly_pack(date) from public, anon;
grant execute on function public.profit_actual(date, date) to authenticated;
grant execute on function public.monthly_pack(date) to authenticated;

commit;
