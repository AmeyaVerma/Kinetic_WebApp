-- T3 07 New booking (redesign). Not applied by T3: Ameya applies it.
-- 1. rks_lane_memory_new(p_party, p_pol, p_pod): Admin only. The last 3 bookings for this customer on this POL to POD,
--    with sell, buy and rebate in USD from the booking's agent rates (per container type x containers). Staff get no rows.
-- 2. rks_customer_check(p_party): Admin only. Outstanding (all open tax invoices) and KYC (IEC and GSTIN on file, or a waiver).
--    No credit limit, on purpose. Overdue keeps coming from customer_overdue.

create or replace function public.rks_lane_memory_new(p_party uuid, p_pol uuid, p_pod uuid)
returns table (ff_id uuid, ref text, created_on date, sell_usd numeric, buy_usd numeric, rebate_usd numeric)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.is_admin() or v_t is null or p_party is null or p_pol is null or p_pod is null then return; end if;
  return query
  with last3 as (
    select f.id, f.ref as r, f.created_at from public.ff_shipments f
     where f.tenant_id = v_t and f.booking_party_id = p_party and f.port_of_loading_id = p_pol and f.destination_port_id = p_pod
       and f.deleted_at is null and not f.is_test and f.parent_id is null
     order by f.created_at desc limit 3),
  qty as (
    select c.ff_shipment_id as fid, c.size_type as t, count(*)::numeric as n from public.ff_containers c
     where c.ff_shipment_id in (select id from last3) group by 1, 2),
  r as (
    select a.ff_shipment_id as fid,
           sum(a.sell_rate * greatest(coalesce(q.n, a.saved_qty, 0), 0)) as s,
           sum(a.buy_rate * greatest(coalesce(q.n, a.saved_qty, 0), 0)) as b,
           sum(a.rebate_rate * greatest(coalesce(q.n, a.saved_qty, 0), 0)) as rb
      from public.ff_agent_rates a left join qty q on q.fid = a.ff_shipment_id and q.t = a.container_type
     where a.tenant_id = v_t and a.currency = 'USD' and a.ff_shipment_id in (select id from last3)
     group by 1)
  select l.id, l.r, l.created_at::date, coalesce(r.s, 0), coalesce(r.b, 0), coalesce(r.rb, 0)
    from last3 l left join r on r.fid = l.id order by l.created_at desc;
end $$;
revoke all on function public.rks_lane_memory_new(uuid, uuid, uuid) from public, anon;
grant execute on function public.rks_lane_memory_new(uuid, uuid, uuid) to authenticated;

create or replace function public.rks_customer_check(p_party uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_out numeric; p public.parties%rowtype;
begin
  if not public.is_admin() or v_t is null or p_party is null then return null; end if;
  select * into p from public.parties where id = p_party and tenant_id = v_t;
  if not found then return null; end if;
  select coalesce(sum(public._invoice_balance(i.id)), 0) into v_out
    from public.invoices i
   where i.party_id = p_party and i.tenant_id = v_t and i.doc_kind = 'Tax Invoice' and i.deleted_at is null
     and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and public._invoice_balance(i.id) > 0.005;
  return jsonb_build_object(
    'outstanding', round(v_out, 2),
    'kyc', case
      when coalesce(trim(p.iec), '') <> '' and coalesce(trim(p.gstin), '') <> '' then 'Complete'
      when coalesce(trim(p.iec_gstin_waiver), '') <> '' then 'Waived'
      when coalesce(trim(p.iec), '') = '' and coalesce(trim(p.gstin), '') = '' then 'IEC and GSTIN missing'
      when coalesce(trim(p.iec), '') = '' then 'IEC missing'
      else 'GSTIN missing' end);
end $$;
revoke all on function public.rks_customer_check(uuid) from public, anon;
grant execute on function public.rks_customer_check(uuid) to authenticated;
