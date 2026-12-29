-- 4041 · Kinetic, Agents and Parties: NVOCC bookings are counted too. The two lists read freight bookings only, so an NVOCC customer or agent said "No bookings yet".
-- One new function that only counts: per party and per agent the bookings, those of this financial year, the open ones, the containers and the last booking date. No names, no amounts.
-- A booking belongs to its booking party. Without that link it goes to the one party with the same name as the booking party, else as the consignee (import) or the shipper (export).
-- An agent counts at the POL, at the POD and as the one who brought the booking, once per booking. Nothing existing is changed. Undo: 4041_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4041 and signature = '(done)') then raise exception '4041 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';

create function public.kl_nvocc_master_counts() returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare v_ten uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_fy date; v jsonb; v_uuid constant text := '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$';
begin
  if auth.uid() is null or v_ten is null or not public.kl_tenant(v_ten) or not public.can_read_nvocc() then return null; end if;
  v_fy := make_date(extract(year from v_today)::int - case when extract(month from v_today) < 4 then 1 else 0 end, 4, 1);
  with p as (select id, legal_name, display_name from public.parties where tenant_id = v_ten and merged_into is null),
  nm as (select x.k, min(x.id::text)::uuid id from (select id, lower(btrim(legal_name)) k from p union select id, lower(btrim(display_name)) from p) x where x.k <> '' group by x.k having count(distinct x.id) = 1),
  b as (
    select b.id, b.direction = 'Import' imp, coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date) d, b.pol_a, b.pod_a, b.canvassed_by_agent_id by_a,
           not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null) open,
           greatest(coalesce(b.container_qty, 0), (select count(*) from public.booking_containers c where c.booking_id = b.id and coalesce(c.release_reason, '') not in ('swapped', 'unallocated', 'handed_to_import')))::int n,
           case when b.container_type like '20%' then 1 else 2 end f,
           coalesce((select p.id from p where p.id::text = lower(b.booking_party_id)), (select nm.id from nm where nm.k = lower(btrim(b.booking_party_name))),
                    (select nm.id from nm where nm.k = lower(btrim(case when b.direction = 'Import' then b.consignee else b.shipper end)))) party
      from (select x.*, case when lower(x.origin_agent_id) ~ v_uuid then x.origin_agent_id::uuid end pol_a,
                   coalesce(x.pod_agent_id, case when lower(x.destination_agent_id) ~ v_uuid then x.destination_agent_id::uuid end) pod_a
              from public.bookings x where x.tenant_id = v_ten and x.module = 'nvocc' and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and not coalesce(x.is_test, false)) b)
  select jsonb_build_object(
    'parties', (select coalesce(jsonb_agg(to_jsonb(z)), '[]') from (select b.party id, count(*)::int total, (count(*) filter (where b.d >= v_fy))::int fy, (count(*) filter (where b.open))::int open, max(b.d) last, bool_or(b.imp) imp, bool_or(not b.imp) exp
                    from b where b.party is not null group by 1) z),
    'agents', (select coalesce(jsonb_agg(to_jsonb(z)), '[]') from (select a.id, count(*)::int total, (count(*) filter (where b.d >= v_fy))::int fy, (count(*) filter (where b.open))::int open, max(b.d) last,
                    coalesce(sum(b.n) filter (where b.d >= v_fy), 0)::int boxes, coalesce(sum(b.n * b.f) filter (where b.d >= v_fy), 0)::int teu
                    from b cross join lateral (select distinct u.id from unnest(array[b.pol_a, b.pod_a, b.by_a]) u(id) where u.id is not null) a group by a.id) z)) into v;
  return v;
end $f$;
revoke all on function public.kl_nvocc_master_counts() from public, anon;
grant execute on function public.kl_nvocc_master_counts() to authenticated;
insert into public._functions_before (migration, signature, body) values (4041, '(done)', 'select 1');
notify pgrst, 'reload schema';
