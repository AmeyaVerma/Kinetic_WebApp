-- SQL 2296: live figures on the company picker cards (Siddharth, 20 Dec: "let the information on the card be real time data only 2 or 3,
-- teus, bookings and port lanes used, make something like that for cfs too").
-- Read-only. Returns figures only for companies the signed-in person belongs to, counted since 1 April (financial year to date).
-- RKS (ff_shipments): a = bookings, b = TEUs, c = port lanes. Kinetic (bookings): same three. Fedrex (CFS): a = job orders,
-- b = containers in the CFS now, c = containers handled. Test, deleted, cancelled and voided rows are left out.
create or replace function public.chooser_stats()
returns table(tenant_id uuid, kind text, a integer, b integer, c integer)
language sql stable security definer set search_path = public
as $$
  with fy as (
    select case when extract(month from now() at time zone 'Asia/Kolkata') >= 4
      then make_date(extract(year from now() at time zone 'Asia/Kolkata')::int, 4, 1)
      else make_date(extract(year from now() at time zone 'Asia/Kolkata')::int - 1, 4, 1) end::timestamptz as start
  ),
  mine as (
    select t.id, case when t.name ilike '%kinetic%' then 'kinetic' when t.name ilike '%fedrex%' then 'fedrex' else 'rks' end as kind
    from public.tenants t join public.memberships m on m.tenant_id = t.id and m.user_id = auth.uid()
  ),
  rks as (
    select s.tenant_id, s.id, coalesce(s.port_of_loading, s.origin) as pol, s.destination as pod,
      coalesce(nullif((select sum(case when coalesce(fc.size_type, '') like '2%' then 1 else 2 end) from public.ff_containers fc where fc.ff_shipment_id = s.id), 0),
        coalesce(nullif(regexp_replace(s.number_of_containers::text, '\D', '', 'g'), '')::int, 0) * case when coalesce(s.size_of_container, '20') like '2%' then 1 else 2 end) as teu
    from public.ff_shipments s, fy
    where s.created_at >= fy.start and s.deleted_at is null and s.cancelled_at is null and coalesce(s.is_test, false) = false
  ),
  kin as (
    select b.tenant_id, b.id, b.pol, b.pod,
      coalesce(nullif(regexp_replace(coalesce(b.container_qty::text, b.number_of_containers::text, ''), '\D', '', 'g'), '')::int, 0) * case when coalesce(b.size_of_container, b.container_type, '20') like '2%' then 1 else 2 end as teu
    from public.bookings b, fy
    where b.created_at >= fy.start and coalesce(b.cancelled, false) = false and b.voided_at is null and coalesce(b.is_test, false) = false
  )
  select m.id, m.kind,
    case m.kind when 'rks' then (select count(*) from rks where rks.tenant_id = m.id)
                when 'kinetic' then (select count(*) from kin where kin.tenant_id = m.id)
                else (select count(*) from public.cfs_job_orders j, fy where j.tenant_id = m.id and j.created_at >= fy.start and j.cancelled_at is null) end::int,
    case m.kind when 'rks' then (select coalesce(sum(teu), 0) from rks where rks.tenant_id = m.id)
                when 'kinetic' then (select coalesce(sum(teu), 0) from kin where kin.tenant_id = m.id)
                else (select count(*) from public.cfs_containers k where k.tenant_id = m.id and k.cfs_in_date is not null and k.cfs_out_date is null) end::int,
    case m.kind when 'rks' then (select count(distinct (rks.pol, rks.pod)) from rks where rks.tenant_id = m.id and rks.pol is not null and rks.pod is not null)
                when 'kinetic' then (select count(distinct (kin.pol, kin.pod)) from kin where kin.tenant_id = m.id and kin.pol is not null and kin.pod is not null)
                else (select count(*) from public.cfs_containers k, fy where k.tenant_id = m.id and k.cfs_in_date::date >= fy.start::date) end::int
  from mine m
$$;
revoke all on function public.chooser_stats() from public, anon;
grant execute on function public.chooser_stats() to authenticated;
