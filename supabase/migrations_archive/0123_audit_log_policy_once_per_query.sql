-- The audit log has ~31,000 rows and its policy called is_admin() and
-- auth_tenant_id() for EVERY row. For a non-admin (a portal user) that meant
-- tens of thousands of function calls to return nothing, and the request timed
-- out with a server error. Wrapping each call in a sub-select makes Postgres
-- evaluate it once per query. Who can read what is unchanged.
drop policy if exists "Admins can view audit log" on public.audit_log;
create policy "Admins can view audit log" on public.audit_log for select
  using ((select public.is_admin()) and tenant_id = (select public.auth_tenant_id()));
