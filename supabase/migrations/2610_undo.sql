-- Undo 2610: drops the walls and puts the three functions back as they were.
begin;
drop policy if exists wall_2610_company on public.portal_accounts;
drop policy if exists wall_2610_monthly_exports on storage.objects;
drop policy if exists wall_2610_company on public.bl_containers;
do $$
declare t text; r record;
begin
  foreach t in array array['agent_branches','agent_contacts','agent_documents','empty_depot_branches','empty_depot_contacts','empty_depot_documents',
                           'cfs_branches','cfs_contacts','cfs_documents','surveyor_branches','surveyor_contacts','surveyor_documents'] loop
    execute format('drop policy if exists wall_2610_company on public.%I', t);
  end loop;
  foreach t in array array['vessels','vessel_voyages','empty_depots','cfs','surveyors','chas'] loop
    execute format('drop policy if exists wall_2610_company_read on public.%I', t);
  end loop;
  for r in select def from public._walls_2610_backup loop execute r.def; end loop;
end $$;
commit;
