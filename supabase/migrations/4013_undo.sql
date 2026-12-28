-- Undo 4013: Kinetic freight as before. A step that was ticked meanwhile is switched off, not deleted, so no tick is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; v uuid[]; begin
  if not exists (select 1 from public._functions_before where migration = 4013 and signature = '(done)') then raise exception '4013 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4013 and left(signature, 1) <> '(' loop execute r.body; end loop;
  execute 'create or replace view public.bl_auto_latest_files as ' || (select body from public._functions_before where migration = 4013 and signature = '(view) bl_auto_latest_files');
  select string_to_array(nullif(body, ''), ',')::uuid[] into v from public._functions_before where migration = 4013 and signature = '(steps)';
  delete from public.lifecycle_steps s where s.id = any(v) and not exists (select 1 from public.ff_lifecycle_ticks t where t.step_id = s.id);
  update public.lifecycle_steps s set active = false where s.id = any(v);
end $u$;
alter policy "bl auto runs read" on public.bl_auto_runs using ((select public.is_rks_tenant(public.auth_tenant_id())) and (select public.auth_role()) = 'admin');
update public.lifecycle_steps s set active = true from public.tenants k where k.id = s.tenant_id and k.portal_code = 'kinetic' and s.code = 'exp_empty_return' and s.mode is not null;
delete from public.access_grants where granted_by = '4013: as on RKS';
update public.access_sets a set keys = string_to_array(b.body, ',') from public._functions_before b where b.migration = 4013 and b.signature = '(set) ' || a.name and a.company_kind = 'kinetic';
select public.ff_recompute_lifecycle(f.id) from public.ff_shipments f join public.tenants k on k.id = f.tenant_id and k.portal_code = 'kinetic' where f.deleted_at is null and not coalesce(f.lc_closed, false);
delete from public._functions_before where migration = 4013;
notify pgrst, 'reload schema';
