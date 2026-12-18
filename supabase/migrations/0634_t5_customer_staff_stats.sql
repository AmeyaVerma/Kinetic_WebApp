-- 0634_t5_customer_staff_stats
-- Redesign screen 23 (Customers): staff see the overdue invoice COUNT and the average clearance in days instead of money.
-- This function returns counts and days only, never an amount, so it is safe for staff. Test and deleted records are left out.
-- "Overdue" = an issued Tax Invoice or Debit Note, not paid, past its due date. "Average clearance" = days from invoice date to the receipt that cleared it.
-- Read only. Rollback: drop function.
create or replace function public.rks_customer_staff_stats(p_party uuid) returns table (overdue_count integer, avg_clearance_days numeric, open_bookings integer, bookings_fy integer)
language sql stable security definer set search_path to 'public' as $$
  with fy as (select case when extract(month from (now() at time zone 'Asia/Kolkata')) >= 4 then make_date(extract(year from (now() at time zone 'Asia/Kolkata'))::int, 4, 1)
                          else make_date(extract(year from (now() at time zone 'Asia/Kolkata'))::int - 1, 4, 1) end as s)
  select
    (select count(*)::int from public.invoices i where i.party_id = p_party and i.tenant_id = public.auth_tenant_id() and i.type = 'AR' and i.doc_kind in ('Tax Invoice', 'Debit Note')
        and not i.is_test and i.deleted_at is null and i.status not in ('Draft', 'Cancelled', 'Void', 'Paid') and i.paid_at is null and i.due_date is not null and i.due_date < current_date),
    (select round(avg(extract(day from (i.paid_at - i.invoice_date::timestamp)))::numeric, 0) from public.invoices i where i.party_id = p_party and i.tenant_id = public.auth_tenant_id() and i.type = 'AR'
        and not i.is_test and i.deleted_at is null and i.paid_at is not null),
    (select count(*)::int from public.ff_shipments f where f.booking_party_id = p_party and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null and not f.is_test and f.parent_id is null and not coalesce(f.lc_closed, false)),
    (select count(*)::int from public.ff_shipments f where f.booking_party_id = p_party and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null and not f.is_test and f.parent_id is null and (f.created_at at time zone 'Asia/Kolkata')::date >= (select s from fy))
  where public._rks_ok() and (select public.is_staff());
$$;
revoke all on function public.rks_customer_staff_stats(uuid) from public, anon;
grant execute on function public.rks_customer_staff_stats(uuid) to authenticated;
