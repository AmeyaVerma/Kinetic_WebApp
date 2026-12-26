-- A second run stops here and changes nothing; 3706_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3706 and signature = '(done)') then raise exception '3706 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3706 The counts of the Everything page (E6: S9) that no other read of the page brings, in one call. Admins only, RKS and Kinetic (switch everything).
-- Nothing is worked out here a second time: each figure is the answer of the function behind the page it opens
--   stages       running NVOCC bookings and their stage         kl_stages, as on /nvocc?show=open (empties all back = only waits to be closed)
--   boxes        our containers with their days left            kl_mnr_boxes, as on Free days & M&R
--   agents       agents, test ones left out                     /agents
--   settle       NVOCC statements not settled                   /soa/nvocc
--   agreements   agency agreements in force                     kl_agency_agreements
--   repairs      repair jobs not closed or refused              kl_mnr_board
--   soa_agents   RKS: agents with a month to settle             rks_soa_home, as on /soa
create or replace function public.md_everything() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_out jsonb;
begin
  if v_t is null or public.is_admin() is not true or not public.feature_on(v_t, 'everything') then
    raise exception 'The Everything page is for Admins.' using errcode = 'insufficient_privilege';
  end if;
  v_out := jsonb_build_object('agents', (select count(*) from public.agents a where a.tenant_id = v_t and not coalesce(a.is_test, false)));
  if public.kl_tenant(v_t) then
    return v_out || jsonb_build_object(
      'stages', coalesce((select jsonb_agg(jsonb_build_object('id', s.booking_id, 'no', s.stage_no, 'stage', s.stage, 'held', s.held))
                            from public.kl_stages() s join public.bookings b on b.id = s.booking_id
                           where s.status not in ('Closed', 'Cancelled', 'Empty returned') and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)), '[]'),
      'boxes', coalesce((select jsonb_agg(jsonb_build_object('b', x -> 'booking_id', 'no', x -> 'no', 'back', x -> 'back', 'left', x -> 'left')) from jsonb_array_elements(public.kl_mnr_boxes()) x), '[]'),
      'settle', (select count(*) from public.kl_settlement_list() l where l.status <> 'settled'),
      'agreements', (select count(*) from public.kl_agency_agreements g where g.tenant_id = v_t and g.status = 'active'),
      'repairs', (select count(*) from public.kl_mnr_board() j where j.stage not in ('closed', 'rejected')));
  end if;
  return v_out || jsonb_build_object('soa_agents', (select count(distinct r ->> 'agent_id') from jsonb_array_elements(public.rks_soa_home()) r));
end $$;
revoke all on function public.md_everything() from public, anon;
grant execute on function public.md_everything() to authenticated;

insert into public._functions_before (migration, signature, body) values (3706, '(done)', 'select 1');
notify pgrst, 'reload schema';
