-- 0570 (RKS redesign, T4 step 1: money cut, base). Adds the two pieces every later screen uses:
--  * is_company_admin(company) and money_visible(company): true only for an Admin of that company (later also a 'see' grant on a money line).
--  * ff_shipments_staff: the booking list WITHOUT the money columns (sell_amount, quoted_sell). Staff screens read this view.
--  * ff_money(p_ff): the booking's money figures, NULL unless money_visible().
-- Existing money tables keep their Admin-only / tick-gated policies (checked in the proof); profit ticks stay Admin-only (0554).
begin;

create or replace function public.is_company_admin(p_company uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id
                  where m.user_id = auth.uid() and m.tenant_id = p_company and m.role = 'admin' and p.status = 'Active')
$$;

create or replace function public.money_visible(p_company uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_company_admin(p_company)
$$;

create or replace view public.ff_shipments_staff with (security_invoker = true) as
  select id, tenant_id, ref, mode, customer_id, customer_name, origin, destination, incoterm, stage, parent_id, carrier_name, agent_id, special_handling,
         workflow_status, container_type, number_of_containers, size_of_container, commodity, hs_code, packages, package_type, gross_weight_kg, net_weight_kg,
         hazmat_status, vessel_name, voyage_no, terminal, mbl_no, hbl_no, shipper, consignee, notify_party, created_at, days_of_credit, volume_m3,
         booking_party_id, shipper_party_id, consignee_party_id, notify_party_id, origin_port_id, destination_port_id, is_test, booking_type,
         port_of_loading_id, port_of_loading, pol_eta, pol_etd, pod_eta, pod_etd, line_id, line_name, line_booking_no, agent_name, agent_booking_no,
         on_hold, hold_reason, lc_stage, lc_done, lc_total, lc_closed, lc_next, free_days, closed_at, fpod, fpod_port_id, vessel_id, voyage_id, deleted_at
    from public.ff_shipments;
grant select on public.ff_shipments_staff to authenticated;

create or replace function public.ff_money(p_ff uuid)
returns table(sell_amount numeric, quoted_sell numeric)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  return query select s.sell_amount, s.quoted_sell from public.ff_shipments s
   where s.id = p_ff and s.tenant_id = public.auth_tenant_id() and public.money_visible(s.tenant_id);
end $$;
revoke all on function public.ff_money(uuid) from public, anon;
grant execute on function public.ff_money(uuid) to authenticated;

commit;
