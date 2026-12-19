-- Undo 2175: puts every booking 2175 touched back as it was (vessel, voyage, the typed names and all dates), then removes the vessels and
-- voyages 2175 added to master data, unless something added since uses them.
do $$
begin
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  perform set_config('app.master_change_apply', '1', true);
  -- voyage_id and vessel_id first, so ff_voyage_fill does not copy master values back over the restored ones
  update public.ff_shipments s set voyage_id = b.voyage_id, vessel_id = b.vessel_id from public.rks_2175_backup b where b.id = s.id;
  update public.ff_shipments s set vessel_name = b.vessel_name, voyage_no = b.voyage_no, pol_eta = b.pol_eta, pol_etd = b.pol_etd, pod_eta = b.pod_eta, etd = b.etd, eta = b.eta
    from public.rks_2175_backup b where b.id = s.id;
  delete from public.vessel_voyages v using public.rks_2175_added a
   where a.kind = 'voyage' and a.id = v.id and not exists (select 1 from public.ff_shipments s where s.voyage_id = v.id);
  delete from public.vessels v using public.rks_2175_added a
   where a.kind = 'vessel' and a.id = v.id and not exists (select 1 from public.ff_shipments s where s.vessel_id = v.id)
     and not exists (select 1 from public.vessel_voyages x where x.vessel_id = v.id);
  delete from public.rks_2175_added a where not exists (select 1 from public.vessels v where v.id = a.id) and not exists (select 1 from public.vessel_voyages v where v.id = a.id);
  perform set_config('app.key_change', '', true);
  perform set_config('app.lifecycle_apply', '', true);
  perform set_config('app.master_change_apply', '', true);
end $$;
-- When the result is checked: drop table public.rks_2175_backup; drop table public.rks_2175_added;
