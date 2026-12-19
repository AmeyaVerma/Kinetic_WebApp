-- Fix to 0147: can_read_invoices listed only admin, finance, ops and documentation, which dropped the roles that
-- can_read_accounts() already allows (Management). Keep every existing reader and add Operations and Documentation.
create or replace function public.can_read_invoices() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.can_read_accounts() or public.auth_role() in ('ops', 'documentation')
$$;
