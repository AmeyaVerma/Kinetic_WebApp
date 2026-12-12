-- 0791 (change 185, Reports track): the group view of RKS + Kinetic + Fedrex volumes on the RKS Reports page.
-- NOT APPLIED. Files only: Ameya applies it when he says yes.
-- Counts only: bookings, containers and TEU per company, month and direction. No amount of any kind is read or returned.
-- Each company's rows are closed to the others by row-level security, so this reads them in a security definer function.
--   It answers ONLY for the companies where the caller is an Admin (membership role 'admin', active profile); for anyone else it
--   returns nothing. It never returns a booking, a name or a port: only the monthly counts.
-- Sources (test, voided, cancelled-by-void and deleted records left out, like the screens do):
--   RKS and any freight bookings: ff_shipments (top-level bookings), by booking request date (lifecycle step 1), else the day made.
--     Containers = container lines, or the booking's own count when larger. TEU = each sized line by its size, the rest by the
--     booking's own size/type (the Import TEU = 0 fix, same rule as the screen); containers with no size anywhere add no TEU.
--   Kinetic NVOCC: bookings (voided ones left out), by booking date, else the day made; container_qty, else number_of_containers.
--   Fedrex CFS: cfs_job_orders with their cfs_containers, as imports, by ETA, else the day made.
-- 1 TEU = a 20 ft container; 40 ft and 45 ft = 2 (ISO 6346 codes such as 22G1 / 45G1 / L5G1 are read too).

create or replace function public.ops_teu_factor(p text) returns int language sql immutable set search_path = public as $$
  select case
    when p is null or btrim(p) = '' then 0
    when upper(p) ~ '(^|[^0-9])20([^0-9]|$)' then 1
    when upper(p) ~ '(^|[^0-9])(40|45)([^0-9]|$)' then 2
    when upper(regexp_replace(p, '\s', '', 'g')) ~ '^2[0-9A-Z][A-Z][0-9A-Z]$' then 1
    when upper(regexp_replace(p, '\s', '', 'g')) ~ '^[4L][0-9A-Z][A-Z][0-9A-Z]$' then 2
    else 0 end
$$;

create or replace function public.ops_lead_int(p text) returns int language sql immutable set search_path = public as $$
  select coalesce(nullif(substring(coalesce(p, '') from '^\s*([0-9]{1,6})'), '')::int, 0)
$$;

create or replace function public.ops_group_volumes(p_from date, p_to date)
returns table (company_id uuid, company text, month text, direction text, bookings bigint, containers bigint, teu bigint)
language sql stable security definer set search_path = public as $$
  with mine as (
    select m.tenant_id
    from public.memberships m
    join public.profiles pr on pr.id = m.user_id and pr.status = 'Active'
    where m.user_id = auth.uid() and m.role = 'admin'
  ),
  ff as (
    select s.tenant_id,
           case when s.booking_type = 'Import' then 'Import' else 'Export' end as dir,
           coalesce(
             (select min(d.step_date)::date from public.ff_step_dates d
               where d.ff_shipment_id = s.id and d.step_code in ('imp_request', 'exp_request') and d.step_date is not null),
             (s.created_at at time zone 'Asia/Kolkata')::date) as day,
           greatest(coalesce(c.n, 0), public.ops_lead_int(s.number_of_containers::text)) as cont,
           coalesce(c.t, 0) as typed_teu,
           coalesce(c.typed, 0) as typed_n,
           greatest(public.ops_teu_factor(concat_ws(' ', s.size_of_container::text, s.container_type::text)),
                    public.ops_teu_factor(s.container_type::text), public.ops_teu_factor(s.size_of_container::text)) as own
    from public.ff_shipments s
    left join lateral (
      select count(*) as n,
             sum(public.ops_teu_factor(x.size_type::text)) as t,
             count(*) filter (where public.ops_teu_factor(x.size_type::text) > 0) as typed
      from public.ff_containers x where x.ff_shipment_id = s.id
    ) c on true
    where s.tenant_id in (select tenant_id from mine)
      and s.is_test = false and s.deleted_at is null and s.parent_id is null
  ),
  ff_rows as (
    select tenant_id, dir, day, cont,
           typed_teu + greatest(cont - typed_n, 0) * own as teu
    from ff
  ),
  nv as (
    select b.tenant_id, case when b.direction = 'Import' then 'Import' else 'Export' end as dir,
           coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date) as day,
           case when coalesce(b.container_qty, 0) > 0 then b.container_qty else public.ops_lead_int(b.number_of_containers::text) end as cont,
           greatest(public.ops_teu_factor(concat_ws(' ', b.size_of_container::text, b.container_type::text)),
                    public.ops_teu_factor(b.container_type::text), public.ops_teu_factor(b.size_of_container::text)) as own
    from public.bookings b
    where b.tenant_id in (select tenant_id from mine)
      and b.is_test = false and coalesce(b.voided, false) = false
  ),
  cfs as (
    select j.tenant_id, 'Import'::text as dir,
           coalesce(j.eta, (j.created_at at time zone 'Asia/Kolkata')::date) as day,
           count(c.id) as cont,
           coalesce(sum(public.ops_teu_factor(concat_ws(' ', c.size, c.ctype))), 0) as teu
    from public.cfs_job_orders j
    left join public.cfs_containers c on c.job_order_id = j.id and c.tenant_id = j.tenant_id
    where j.tenant_id in (select tenant_id from mine)
    group by j.id, j.tenant_id, j.eta, j.created_at
  ),
  allrows as (
    select tenant_id, dir, day, cont::bigint as cont, teu::bigint as teu from ff_rows
    union all select tenant_id, dir, day, cont::bigint, (cont * own)::bigint from nv
    union all select tenant_id, dir, day, cont::bigint, teu::bigint from cfs
  )
  select a.tenant_id, t.name, to_char(a.day, 'YYYY-MM'), a.dir, count(*)::bigint, sum(a.cont)::bigint, sum(a.teu)::bigint
  from allrows a
  join public.tenants t on t.id = a.tenant_id
  where a.day between p_from and p_to
  group by a.tenant_id, t.name, to_char(a.day, 'YYYY-MM'), a.dir
  order by t.name, 3, a.dir
$$;

revoke all on function public.ops_group_volumes(date, date) from public, anon;
grant execute on function public.ops_group_volumes(date, date) to authenticated;
grant execute on function public.ops_teu_factor(text) to authenticated;
grant execute on function public.ops_lead_int(text) to authenticated;
