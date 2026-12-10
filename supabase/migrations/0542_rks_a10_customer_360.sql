-- 0542 (RKS 10 Dec spec, A10): Customer 360. One read for the overview block, and a separate Admin-only profit trend.
-- rks_customer_360: this company's bookings of the party (test bookings left out), the unpaid invoices and outstanding amount in INR and USD
-- (only for people with the invoice-amounts tick), and the last mail queued or sent for this customer. Runs as the caller, so company rows only.
-- rks_customer_profit: Admin only at the database (is_admin), monthly sell less vendor cost in INR, the same basis as the Profit report.
create or replace function public.rks_customer_360(p_party uuid) returns jsonb
language plpgsql stable security invoker set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_b jsonb; v_i jsonb := null; v_m jsonb; v_email text;
begin
  if v_t is null or p_party is null or not exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%') then return null; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) into v_b from (
    select f.id, f.ref, f.booking_type, f.lc_stage, coalesce(f.lc_closed, false) as closed, f.port_of_loading as pol, f.destination as pod,
           coalesce(f.pol_etd, f.etd) as etd, f.created_at
      from public.ff_shipments f
     where f.tenant_id = v_t and f.booking_party_id = p_party and f.deleted_at is null and not f.is_test and f.parent_id is null
     order by f.created_at desc limit 100) x;
  if public.can('acc.invoice_amounts.view') then
    select jsonb_build_object(
      'outstanding_inr', coalesce(sum(i.total_inr) filter (where i.currency = 'INR'), 0),
      'outstanding_usd', coalesce(sum(i.grand_total) filter (where i.currency = 'USD'), 0),
      'other_currency_inr', coalesce(sum(i.total_inr) filter (where i.currency not in ('INR', 'USD')), 0),
      'count', count(*),
      'rows', coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'no', coalesce(i.zoho_invoice_number, i.invoice_no), 'date', i.invoice_date, 'due', i.due_date, 'currency', i.currency,
               'amount', case when i.currency = 'INR' then i.total_inr else i.grand_total end, 'zoho', i.zoho_status) order by i.due_date nulls last), '[]'::jsonb)) into v_i
      from public.invoices i
     where i.tenant_id = v_t and i.party_id = p_party and i.deleted_at is null and not i.is_test and i.paid_at is null
       and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void') and coalesce(i.doc_kind, 'Tax Invoice') in ('Tax Invoice', 'Debit Note');
  end if;
  select p.email into v_email from public.parties p where p.id = p_party and p.tenant_id = v_t;
  select to_jsonb(x) into v_m from (
    select o.created_at as at, o.subject, o.status, o.recipient from public.notification_outbox o
     where o.tenant_id = v_t and o.channel = 'email'
       and ((v_email is not null and lower(o.recipient) = lower(v_email)) or o.entity_id::text in (select f.id::text from public.ff_shipments f where f.tenant_id = v_t and f.booking_party_id = p_party))
     order by o.created_at desc limit 1) x;
  return jsonb_build_object('bookings', v_b, 'invoices', v_i, 'last_mail', v_m);
end $$;

create or replace function public.rks_customer_profit(p_party uuid) returns table (month date, sell_inr numeric, cost_inr numeric, profit_inr numeric, bookings int)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then return; end if;
  return query
  with b as (select f.id, date_trunc('month', f.created_at)::date as m from public.ff_shipments f
              where f.tenant_id = public.auth_tenant_id() and f.booking_party_id = p_party and f.deleted_at is null and not f.is_test and f.parent_id is null),
  s as (select i.ff_shipment_id as fid, sum(case when l.currency = 'INR' then x.sgn * l.qty * l.rate when l.ex_rate > 1 then x.sgn * l.qty * l.rate * l.ex_rate else 0 end) as v
          from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
          cross join lateral (select case i.doc_kind when 'Credit Note' then -1 when 'Tax Invoice' then 1 when 'Debit Note' then 1 else 0 end as sgn) x
         where i.tenant_id = public.auth_tenant_id() and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and x.sgn <> 0 group by 1),
  c as (select v.ff_shipment_id as fid, sum(case when v.currency = 'INR' then v.amount else v.amount_inr end) as v from public.vendor_bills v
         where v.tenant_id = public.auth_tenant_id() and v.status <> 'Rejected' group by 1)
  select b.m, coalesce(sum(s.v), 0), coalesce(sum(c.v), 0), coalesce(sum(s.v), 0) - coalesce(sum(c.v), 0), count(*)::int
    from b left join s on s.fid = b.id left join c on c.fid = b.id group by b.m order by b.m;
end $$;
revoke all on function public.rks_customer_360(uuid) from public, anon;
revoke all on function public.rks_customer_profit(uuid) from public, anon;
grant execute on function public.rks_customer_360(uuid) to authenticated;
grant execute on function public.rks_customer_profit(uuid) to authenticated;
