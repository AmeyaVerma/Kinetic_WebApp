-- 0541 (RKS 10 Dec spec, A22): smart defaults from past bookings. When a booking party and a port of loading are picked, read the last 5 non-test bookings of
-- the SAME company, the same party and the same POL, and suggest the most common Agent, Line, Vessel (only if it is still in the Vessels master), Incoterm,
-- Free days, Final destination and Commodity. Fewer than 2 past bookings: nothing is suggested. Runs as the caller (RLS), so only this company's rows are read;
-- Kinetic bookings are never read and the function does nothing outside RKS. No money field is read or returned.
create or replace function public.rks_booking_suggestions(p_party uuid, p_pol uuid)
returns jsonb language plpgsql stable security invoker set search_path to 'public'
as $$
declare v_t uuid := public.auth_tenant_id(); n int; r jsonb;
begin
  if v_t is null or p_party is null or p_pol is null or not exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%') then return jsonb_build_object('n', 0); end if;
  with last5 as (
    select f.* from public.ff_shipments f
     where f.tenant_id = v_t and f.booking_party_id = p_party and f.port_of_loading_id = p_pol and not f.is_test and f.deleted_at is null and f.parent_id is null
     order by f.created_at desc limit 5
  )
  select count(*) into n from last5;
  if n < 2 then return jsonb_build_object('n', n); end if;
  with last5 as (
    select f.* from public.ff_shipments f
     where f.tenant_id = v_t and f.booking_party_id = p_party and f.port_of_loading_id = p_pol and not f.is_test and f.deleted_at is null and f.parent_id is null
     order by f.created_at desc limit 5
  )
  select jsonb_build_object(
    'n', n,
    'agent', (select to_jsonb(x) from (select agent_ref as id, agent_name as name from last5 where agent_ref is not null group by 1, 2 order by count(*) desc, max(created_at) desc limit 1) x),
    'line', (select to_jsonb(x) from (select line_id as id, line_name as name from last5 where line_id is not null group by 1, 2 order by count(*) desc, max(created_at) desc limit 1) x),
    'vessel', (select to_jsonb(x) from (select l.vessel_id as id, l.vessel_name as name from last5 l join public.vessels v on v.id = l.vessel_id and v.pending_by is null group by 1, 2 order by count(*) desc, max(l.created_at) desc limit 1) x),
    'incoterm', (select incoterm from last5 where coalesce(incoterm, '') <> '' group by 1 order by count(*) desc, max(created_at) desc limit 1),
    'free_days', (select free_days from last5 where free_days is not null group by 1 order by count(*) desc, max(created_at) desc limit 1),
    'fpod', (select to_jsonb(x) from (select fpod_port_id as id, fpod as name from last5 where coalesce(fpod, '') <> '' group by 1, 2 order by count(*) desc, max(created_at) desc limit 1) x),
    'commodity', (select commodity from last5 where coalesce(trim(commodity), '') <> '' group by 1 order by count(*) desc, max(created_at) desc limit 1)
  ) into r;
  return r;
end $$;
revoke all on function public.rks_booking_suggestions(uuid, uuid) from public, anon;
grant execute on function public.rks_booking_suggestions(uuid, uuid) to authenticated;
