-- 010  Sample data for a LOCAL or branch database only. Every row is is_test where the table has the flag.
-- Do not run on production. Mirrors the names and numbers used in the mockups so screens can be checked side by side.
-- Assumes the stub (test/00) or a Supabase branch where the Kinetic tenant id exists.

do $$
declare
  k uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  p_meridian uuid; a_gulf uuid; d_mumbai uuid; b_exp uuid; b_imp uuid; agr uuid;
begin
  insert into public.parties (tenant_id, code, legal_name, display_name, is_test)
  values (k, 'MERT', 'Meridian Tiles Pvt Ltd', 'Meridian Tiles', true) returning id into p_meridian;
  insert into public.agents (tenant_id, code, name, ports_covered, status, is_test)
  values (k, 'GSS', 'Gulf Star Shipping LLC', array['AEJEA'], 'Active', true) returning id into a_gulf;
  insert into public.empty_depots (tenant_id, name, code, city) values (k, 'Speedy CFS Empty Yard', 'SPDY', 'Navi Mumbai') returning id into d_mumbai;

  -- 6 boxes with valid ISO 6346 numbers. (Numbers on the mockups are made up and some fail the check digit.)
  insert into public.containers (tenant_id, container_no, size, container_type, hire_status, fleet_status, csc_expiry, status)
  select k, n, '20 FT', 'GP', 'Own', 'available', date '2028-06-30', 'AVAILABLE'
    from unnest(array['CSQU3054383','MSKU9070323','TGHU1234567','KLNU2001361','KLNU2001417','KLNU2002882']) n;

  insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_id, booking_party_name, pol, pod, etd,
                               container_type, container_qty, pod_agent_id, is_test)
  values (k, '', 'nvocc', 'Export', p_meridian::text, 'Meridian Tiles', 'INNSA', 'AEJEA', now() + interval '5 days', '20GP', 2, a_gulf, true)
  returning id into b_exp;
  insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_id, booking_party_name, pol, pod, eta,
                               container_type, container_qty, pod_agent_id, is_test)
  values (k, '', 'nvocc', 'Import', p_meridian::text, 'Meridian Tiles', 'AEJEA', 'INNSA', now() - interval '3 days', '20GP', 2, a_gulf, true)
  returning id into b_imp;

  insert into public.cro_documents (tenant_id, booking_id, status, size_group, qty, depot_id, valid_until, issued_at)
  values (k, b_exp, 'Issued', '20GP', 2, d_mumbai, current_date + 10, now());

  insert into public.soa_agreements (tenant_id, agent_id, ref, valid_from, valid_to, port, status, roles,
                                     commission_basis, commission_value, commission_scope, dnd_kinetic_share_pct)
  values (k, a_gulf, 'KL-AA-007', date '2026-01-01', date '2026-12-31', 'AEJEA', 'active', array['port_agent','canvassing'],
          'pct_ocean_freight', 2.5, 'canvassed_only', 60) returning id into agr;
  insert into public.soa_agreement_rates (agreement_id, charge_name, container, rate, side, collected_by, agent_share_pct, basis)
  values (agr, 'THC destination', '20', 95, 'destination', 'agent', 0, 'per_box'),
         (agr, 'DO fee', null, 50, 'destination', 'agent', 40, 'per_bl');

  raise notice 'sample: export %, import %, agent %, party %', b_exp, b_imp, a_gulf, p_meridian;
end $$;
