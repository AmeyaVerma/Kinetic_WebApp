-- Undo 3320
drop trigger if exists a00_guard_ff_direct_fields on public.ff_shipments;
drop function if exists public.guard_ff_direct_fields();
drop trigger if exists ad_guard_party_overseas on public.parties;
drop function if exists public.guard_party_overseas();
do $x$
begin
  execute replace(pg_get_functiondef('public.ff_kyc_running(uuid)'::regprocedure), 'select exists (select 1 from public.kyc_overrides o where o.id = s.kyc_override_id and o.tenant_id = s.tenant_id and o.granted_by is not null) -- 3320', 'select s.kyc_override_id is not null');
  execute replace(pg_get_functiondef('public.guard_ff_do_release()'::regprocedure), 'v := case when public.is_rks_tenant(new.tenant_id) then nullif(public._rks_do_block_reason(new.id), '''') else public.release_blocked_reason(null, new.id) end; -- 3320', 'v := public.release_blocked_reason(null, new.id);');
end $x$;
