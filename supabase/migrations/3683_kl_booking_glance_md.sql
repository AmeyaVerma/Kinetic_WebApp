-- A second run stops here and changes nothing; 3683_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3683 and signature = '(done)') then raise exception '3683 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3683 (C3): the money side of "Booking at a glance" for the MD view of Kinetic: who, where, what the customer owes, the line's and vendors' invoices, what we sell and what the slot costs.
-- Admins only (kl_sees_profit): anybody else is refused, because buy, slot cost and margin are in it. The margin itself is kl_booking_profit of the money package, asked by the screen.
create or replace function public.kl_booking_glance_md(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); b public.bookings%rowtype;
begin
  if auth.uid() is null or v_t is null or not coalesce(public.kl_sees_profit(), false) then raise exception 'This is for Admins.' using errcode = 'insufficient_privilege'; end if;
  if not public.feature_on(v_t, 'nv_glance') or not public.kl_tenant(v_t) then return null; end if;
  select * into b from public.bookings where id = p_booking and tenant_id = v_t and module = 'nvocc';
  if not found then return null; end if;
  return jsonb_build_object('ref', b.booking_ref, 'customer', b.booking_party_name, 'pol', b.pol, 'pod', b.pod, 'final', nullif(btrim(b.final_place_of_discharge), ''), 'vessel', nullif(concat_ws(' ', nullif(btrim(b.vessel_name), ''), nullif(btrim(b.voyage_no), '')), ''),
    'size', nullif(btrim(coalesce(b.container_type, b.size_of_container)), ''), 'qty', coalesce(b.container_qty, 0),
    'bills', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'no', coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.proforma_no, ''), 'No number yet'), 'kind', i.doc_kind, 'type', i.bill_type, 'currency', coalesce(i.currency, 'INR'),
                'owed', case when i.paid_at is not null or i.status = 'Paid' or i.zoho_status = 'Paid' then 0 else greatest(public._invoice_balance(i.id), 0) end, 'late', greatest((now() at time zone 'Asia/Kolkata')::date - i.due_date, 0)) order by i.invoice_date, i.created_at), '[]')
              from public.invoices i where i.booking_id = p_booking and i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.doc_kind in ('Proforma', 'Tax Invoice', 'Debit Note')),
    'buys', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'no', coalesce(d.vendor_invoice_no, d.file_name), 'vendor', d.vendor, 'currency', coalesce(d.inv_currency, 'INR'), 'total', d.inv_total) order by d.created_at), '[]')
              from public.sales_purchase_docs d where d.booking_id = p_booking and d.tenant_id = v_t and d.removed_at is null),
    'sell', (select coalesce(jsonb_agg(jsonb_build_object('currency', z.c, 'amount', z.a) order by z.c), '[]') from (select coalesce(c.currency, 'USD') c, sum(c.amount) a from public.booking_charges c where c.booking_id = p_booking and c.type = 'sell' group by 1) z),
    'slot', (select coalesce(jsonb_agg(jsonb_build_object('type', c.box_type, 'boxes', c.boxes, 'rate', c.rate, 'currency', c.currency, 'partner', c.slot_partner) order by c.box_type), '[]') from public.kl_booking_slot_costs c where c.booking_id = p_booking and c.tenant_id = v_t));
end $function$;
revoke all on function public.kl_booking_glance_md(uuid) from public, anon;
grant execute on function public.kl_booking_glance_md(uuid) to authenticated;
comment on function public.kl_booking_glance_md(uuid) is '3683: money and names for Booking at a glance on the MD view of Kinetic. Admins only.';

insert into public._functions_before (migration, signature, body) values (3683, '(done)', 'select 1');
notify pgrst, 'reload schema';
