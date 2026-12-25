-- proof: the function body for every company (no membership filter), read-only
with fy as (
    select case when extract(month from now() at time zone 'Asia/Kolkata') >= 4
      then make_date(extract(year from now() at time zone 'Asia/Kolkata')::int, 4, 1)
      else make_date(extract(year from now() at time zone 'Asia/Kolkata')::int - 1, 4, 1) end::timestamptz as start
  ),
  mine as (
    select t.id, case when t.name ilike '%kinetic%' then 'kinetic' when t.name ilike '%fedrex%' then 'fedrex' else 'rks' end as kind
    from public.tenants t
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
  from mine m;
