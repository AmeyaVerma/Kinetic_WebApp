-- 2070 — Zoho by booking: margin and sales/purchase totals Admin only (Ameya, 20 Dec 12:39am IST: "Hide margin").
-- The named viewers (zoho_books_viewers, today Sudarshan) keep the page, each booking's invoices and bills, the counts and what is left
-- to receive and to pay; per-booking sales, purchases and margin, and the totals of documents not yet matched, come back empty for
-- anyone but an Admin. Each answer now says 'admin' so the screens hide those columns. Undo: 2070_undo.sql (puts 1950 back).

create or replace function public.zoho_books_for_booking(p_ff uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); v_sales numeric; v_buy numeric; v_admin boolean := public.is_admin();
begin
  if not public.zoho_books_can_view() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = v_t) then raise exception 'That booking is not in this company.' using errcode = 'no_data_found'; end if;
  select coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'invoice'), 0), coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'bill'), 0)
    into v_sales, v_buy
    from public.zoho_books_docs d where d.tenant_id = v_t and d.ff_shipment_id = p_ff and public._zoho_books_counts(d);
  return jsonb_build_object(
    'sales', case when v_admin then v_sales end, 'purchases', case when v_admin then v_buy end, 'margin', case when v_admin then v_sales - v_buy end, 'admin', v_admin,
    'docs', coalesce((select jsonb_agg(public._zoho_books_doc_json(d) order by d.kind desc, d.doc_date desc nulls last, d.number)
                        from public.zoho_books_docs d where d.tenant_id = v_t and d.removed_at is null and d.ff_shipment_id = p_ff), '[]'::jsonb),
    'suggested', coalesce((select jsonb_agg(public._zoho_books_doc_json(d) order by d.doc_date desc nulls last)
                             from public.zoho_books_docs d where d.tenant_id = v_t and d.removed_at is null and d.ff_shipment_id is null
                              and d.match_state in ('suggested', 'ambiguous') and p_ff = any (d.candidates)), '[]'::jsonb),
    'pending_detail', (select count(*) from public.zoho_books_docs d where d.tenant_id = v_t and d.removed_at is null and d.ff_shipment_id = p_ff and d.detail_modified is null));
end $$;
revoke all on function public.zoho_books_for_booking(uuid) from public, anon;
grant execute on function public.zoho_books_for_booking(uuid) to authenticated;

create or replace function public.zoho_books_by_booking(p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); v_admin boolean := public.is_admin();
begin
  if not public.zoho_books_can_view() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'admin', v_admin,
    'rows', coalesce((select jsonb_agg(x order by x->>'ref' desc) from (
        select jsonb_build_object('ff_id', s.id, 'ref', s.ref, 'customer', s.customer_name, 'booking_type', s.booking_type,
               'sales', case when v_admin then coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'invoice'), 0) end,
               'purchases', case when v_admin then coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'bill'), 0) end,
               'margin', case when v_admin then coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'invoice'), 0) - coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'bill'), 0) end,
               'invoices', count(*) filter (where d.kind = 'invoice'), 'bills', count(*) filter (where d.kind = 'bill'),
               'sales_balance', coalesce(sum(d.balance * coalesce(nullif(d.exchange_rate, 0), 1)) filter (where d.kind = 'invoice'), 0),
               'purchase_balance', coalesce(sum(d.balance * coalesce(nullif(d.exchange_rate, 0), 1)) filter (where d.kind = 'bill'), 0)) x
          from public.zoho_books_docs d join public.ff_shipments s on s.id = d.ff_shipment_id
         where d.tenant_id = v_t and public._zoho_books_counts(d)
           and (p_from is null or d.doc_date >= p_from) and (p_to is null or d.doc_date <= p_to)
         group by s.id, s.ref, s.customer_name, s.booking_type) q), '[]'::jsonb),
    'unmatched', (select jsonb_build_object(
        'invoices', count(*) filter (where d.kind = 'invoice'), 'bills', count(*) filter (where d.kind = 'bill'),
        'sales', case when v_admin then coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'invoice'), 0) end,
        'purchases', case when v_admin then coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'bill'), 0) end)
        from public.zoho_books_docs d
       where d.tenant_id = v_t and d.removed_at is null and d.match_state in ('none', 'ambiguous', 'suggested') and d.status not in ('void', 'draft')
         and (p_from is null or d.doc_date >= p_from) and (p_to is null or d.doc_date <= p_to)));
end $$;
revoke all on function public.zoho_books_by_booking(date, date) from public, anon;
grant execute on function public.zoho_books_by_booking(date, date) to authenticated;
