-- 0808 (M6 item 81): lane memory on a booking lists only OLDER bookings.
-- Before: rks_lane_memory(p_ff) showed the last 5 bookings for the same customer + POL + POD,
-- including bookings made AFTER the one being viewed (so an old booking "remembered" the future).
-- After: only bookings created before this one (ties broken by reference) are listed.
-- Also reads this booking through named columns instead of a whole row.
-- rks_lane_memory_new (new-booking screen) is unchanged: every saved booking is older there.
-- Safe to re-run.

create or replace function public.rks_lane_memory(p_ff uuid)
 returns table(ff_id uuid, ref text, created_on date, sell_usd numeric, buy_usd numeric)
 language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  v_t uuid := public.auth_tenant_id();
  v_party uuid; v_pol uuid; v_pod uuid; v_created timestamptz; v_ref text;
begin
  if not public.is_admin() or v_t is null then return; end if;
  select f.booking_party_id, f.port_of_loading_id, f.destination_port_id, f.created_at, f.ref
    into v_party, v_pol, v_pod, v_created, v_ref
    from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t;
  if not found or v_party is null or v_pol is null or v_pod is null then return; end if;
  return query
  with last5 as (select f.id, f.ref as r, f.created_at from public.ff_shipments f
                  where f.tenant_id = v_t and f.id <> p_ff and f.booking_party_id = v_party
                    and f.port_of_loading_id = v_pol and f.destination_port_id = v_pod
                    and f.deleted_at is null and not f.is_test and f.parent_id is null
                    and (f.created_at < v_created or (f.created_at = v_created and coalesce(f.ref, '') < coalesce(v_ref, '')))
                  order by f.created_at desc limit 5),
  s as (select i.ff_shipment_id as fid, sum(case when l.currency = 'USD' then x.sgn * l.qty * l.rate else 0 end) as v
          from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
          cross join lateral (select case i.doc_kind when 'Credit Note' then -1 when 'Tax Invoice' then 1 when 'Debit Note' then 1 else 0 end as sgn) x
         where i.tenant_id = v_t and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and x.sgn <> 0 group by 1),
  c as (select b.ff_shipment_id as fid, sum(case when b.currency = 'USD' then b.amount else 0 end) as v from public.vendor_bills b
         where b.tenant_id = v_t and b.status <> 'Rejected' group by 1)
  select l5.id, l5.r, l5.created_at::date, coalesce(s.v, 0), coalesce(c.v, 0)
    from last5 l5 left join s on s.fid = l5.id left join c on c.fid = l5.id order by l5.created_at desc;
end $function$;

revoke all on function public.rks_lane_memory(uuid) from public;
grant execute on function public.rks_lane_memory(uuid) to authenticated;
