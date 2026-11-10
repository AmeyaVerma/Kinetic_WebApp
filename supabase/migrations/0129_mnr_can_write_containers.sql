-- Found by the Phase 1 role test: the containers write policy used
-- can_write_masters() (Admin, Ops, Sales, Documentation), so the MNR role, which
-- the matrix gives Full on the MNR module, could not write containers at all.
-- MNR is added; nobody who could write before loses access.
alter policy "write containers" on public.containers
  using ((tenant_id = public.auth_tenant_id()) and (public.can_write_masters() or public.can_write_mnr()))
  with check ((tenant_id = public.auth_tenant_id()) and (public.can_write_masters() or public.can_write_mnr()));
