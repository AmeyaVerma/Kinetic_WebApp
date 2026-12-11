-- 0640 (Wave 2, W1): two-step for Admins on the server, to match the browser gate (spec section 6:
-- "Require two-step sign-in for Admins before money pages and Users and Roles open").
--
-- DO NOT APPLY TONIGHT (Ameya, 11 Dec). Once applied, every Admin is shut out of money data and cannot change
-- Users and Roles until they have set up two-step and entered the code in that sign-in. Apply only after every
-- Admin has two-step on (Settings > Security), on a date Ameya picks.
--
-- How it works: RESTRICTIVE policies are added next to the existing ones. They only narrow access (they are ANDed with
-- every existing policy), so nobody gains anything. They refuse an Admin whose session is not at assurance level aal2.
-- Other roles and the service role (Edge Functions, Zoho jobs) are not affected. A table without RLS switched on is
-- skipped with a notice (RLS is not switched on here, so nothing else changes for it).
--   - Money tables: every read and write.
--   - Users and Roles tables: writes only (Admins still read their own profile and memberships to sign in).
--   - profiles: an Admin may still update their own row before the code (the two-step section writes mfa_enabled).
-- Not covered: SECURITY DEFINER functions (for example set_grant and the SOA functions) bypass RLS. They would need
-- `if not public.two_step_ok() then raise ...` added one by one.
--
-- Roll back:
--   do $r$ declare t record; begin
--     for t in select schemaname, tablename, policyname from pg_policies where policyname like 'w1_two_step_%' loop
--       execute format('drop policy %I on %I.%I', t.policyname, t.schemaname, t.tablename); end loop;
--   end $r$;
--   drop function if exists public.two_step_ok();

create or replace function public.two_step_ok()
returns boolean language sql stable security definer set search_path to 'public'
as $$
  select not public.is_admin() or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
$$;

comment on function public.two_step_ok() is
  'W1 (0640): true unless the caller is an Admin whose session has not passed two-step (aal2).';

do $m$
declare
  money_tables text[] := array[
    -- Invoicing and Zoho sync
    'invoices', 'invoice_lines', 'invoice_receipts', 'invoice_changes', 'booking_charges',
    'purchase_payments', 'vendor_bills', 'vendor_bill_lines',
    'zoho_bank_lines', 'zoho_bank_matches', 'zoho_bills', 'zoho_check_items', 'zoho_checks', 'zoho_connections',
    'zoho_contacts', 'zoho_gst_changes', 'zoho_item_cost_accounts', 'zoho_items', 'zoho_link_suggestions',
    'zoho_mappings', 'zoho_payment_suggestions', 'zoho_receivables', 'zoho_vendor_links', 'party_zoho_links',
    -- Rates, costing and profit
    'rate_cards', 'ff_rate_lines', 'ff_rate_costs', 'ff_rate_audit', 'ff_agent_rates', 'ff_agent_rates_audit',
    'costing_reviews', 'agent_agreed_charges', 'agent_charge_history',
    -- SOA and agent statements
    'soa_agent_bills', 'soa_agreement_dd', 'soa_agreement_rates', 'soa_agreements', 'soa_dd', 'soa_giveback',
    'soa_giveback_notes', 'soa_lines', 'soa_months', 'soa_nothing_to_settle', 'soa_reopens', 'soa_uploads',
    'agent_statements', 'agent_statement_adjustments', 'agent_statement_bookings', 'agent_statement_log',
    'agent_statement_payments', 'agent_year_statement'
  ];
  roles_tables text[] := array[
    'access_grants', 'tab_grants', 'sensitive_grants', 'sensitive_role_defaults', 'memberships', 'access_catalogue'
  ];
  t text;
  c text;
  rls boolean;
begin
  foreach t in array money_tables loop
    select relrowsecurity into rls from pg_class where oid = to_regclass('public.' || t);
    if rls is null then raise notice '0640: % does not exist, skipped', t; continue; end if;
    if not rls then raise notice '0640: % has RLS off, skipped', t; continue; end if;
    execute format('drop policy if exists w1_two_step_all on public.%I', t);
    execute format('create policy w1_two_step_all on public.%I as restrictive for all to authenticated using (public.two_step_ok()) with check (public.two_step_ok())', t);
  end loop;

  foreach t in array roles_tables loop
    select relrowsecurity into rls from pg_class where oid = to_regclass('public.' || t);
    if rls is null then raise notice '0640: % does not exist, skipped', t; continue; end if;
    if not rls then raise notice '0640: % has RLS off, skipped', t; continue; end if;
    foreach c in array array['insert', 'update', 'delete'] loop
      execute format('drop policy if exists %I on public.%I', 'w1_two_step_' || c, t);
      if c = 'insert' then
        execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (public.two_step_ok())', 'w1_two_step_' || c, t);
      elsif c = 'update' then
        execute format('create policy %I on public.%I as restrictive for update to authenticated using (public.two_step_ok()) with check (public.two_step_ok())', 'w1_two_step_' || c, t);
      else
        execute format('create policy %I on public.%I as restrictive for delete to authenticated using (public.two_step_ok())', 'w1_two_step_' || c, t);
      end if;
    end loop;
  end loop;
end $m$;

-- profiles: changing another person's row (role, status) needs two-step; an Admin's own row does not.
drop policy if exists w1_two_step_update on public.profiles;
create policy w1_two_step_update on public.profiles as restrictive for update to authenticated
  using (id = auth.uid() or public.two_step_ok()) with check (id = auth.uid() or public.two_step_ok());
drop policy if exists w1_two_step_delete on public.profiles;
create policy w1_two_step_delete on public.profiles as restrictive for delete to authenticated
  using (public.two_step_ok());
