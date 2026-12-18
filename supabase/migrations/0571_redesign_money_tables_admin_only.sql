-- 0571 (RKS redesign, T4 money cut): until the new role ticks apply, the money tables are Admin-only for RKS.
-- A RESTRICTIVE select policy is added on top of the existing ones; Kinetic and Fedrex are untouched.
begin;
do $do$
declare t text;
begin
  foreach t in array array['ff_rate_lines','ff_agent_rates','ff_rate_costs','ff_vendor_lines','vendor_bills','agent_statements','agent_statement_bookings',
    'soa_agreements','soa_column_maps','soa_dd','soa_giveback','soa_giveback_notes','soa_lines','soa_months','soa_nothing_to_settle','soa_reopens','soa_settle_email_queue','soa_uploads'] loop
    execute format('drop policy if exists rks_money_admin_only on public.%I', t);
    execute format('create policy rks_money_admin_only on public.%I as restrictive for select to authenticated using (not public.is_rks_tenant(tenant_id) or public.money_visible(tenant_id))', t);
  end loop;
end $do$;
commit;
