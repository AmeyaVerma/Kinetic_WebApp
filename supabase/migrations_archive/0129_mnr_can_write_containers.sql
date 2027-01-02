-- Found by the Phase 1 role test: the containers write policy used
-- can_write_masters() (Admin, Ops, Sales, Documentation), so the MNR role, which
-- the matrix gives Full on the MNR module, could not write containers at all,
-- while Ops, Sales and Documentation (View or none on MNR) could.
-- Containers are now writable by Admin and MNR only (can_write_mnr).
alter policy "write containers" on public.containers
  using ((tenant_id = public.auth_tenant_id()) and public.can_write_mnr())
  with check ((tenant_id = public.auth_tenant_id()) and public.can_write_mnr());
