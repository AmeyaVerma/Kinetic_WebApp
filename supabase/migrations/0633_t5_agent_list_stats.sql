-- 0633_t5_agent_list_stats
-- Redesign screens 21 and 22 (Agents): one function gives the list its figures per agent: bookings this financial year, open bookings,
-- containers this year, average transit days, main contact, KYC on file, and (Admin only) the open SOA balance.
-- The SOA balance is cut inside the function: anyone but an Admin gets NULL, so the figure never reaches staff.
-- Test and deleted bookings are left out. Read only. Rollback: drop function.
create or replace function public.rks_agent_list_stats() returns table (
  agent_id uuid, bookings_fy integer, open_bookings integer, containers_fy integer, avg_transit_days numeric,
  main_contact text, main_contact_email text, kyc_on_file boolean, soa_balance numeric)
language sql stable security invoker set search_path to 'public' as $$
  with fy as (select case when extract(month from (now() at time zone 'Asia/Kolkata')) >= 4 then make_date(extract(year from (now() at time zone 'Asia/Kolkata'))::int, 4, 1)
                          else make_date(extract(year from (now() at time zone 'Asia/Kolkata'))::int - 1, 4, 1) end as s),
  b as (
    select f.agent_ref as aid,
           count(*) filter (where (f.created_at at time zone 'Asia/Kolkata')::date >= (select s from fy))::int as fyn,
           count(*) filter (where not coalesce(f.lc_closed, false))::int as openn,
           coalesce(sum((select count(*) from public.ff_containers c where c.ff_shipment_id = f.id)) filter (where (f.created_at at time zone 'Asia/Kolkata')::date >= (select s from fy)), 0)::int as cont,
           avg(nullif(extract(epoch from (f.eta - f.etd)), 0) / 86400.0) filter (where f.eta is not null and f.etd is not null and f.eta >= f.etd) as transit
      from public.ff_shipments f
     where public._rks_ok() and f.tenant_id = public.auth_tenant_id() and f.agent_ref is not null and f.deleted_at is null and not f.is_test and f.parent_id is null
     group by f.agent_ref)
  select a.id, coalesce(b.fyn, 0), coalesce(b.openn, 0), coalesce(b.cont, 0), round(b.transit::numeric, 1),
         (select c.name from public.agent_contacts c where c.agent_id = a.id order by c.is_primary desc, c.created_at limit 1),
         (select c.email from public.agent_contacts c where c.agent_id = a.id order by c.is_primary desc, c.created_at limit 1),
         exists (select 1 from public.agent_documents d where d.agent_id = a.id and d.doc_type ilike '%kyc%'),
         case when public.auth_role() = 'admin' then (select coalesce(sum(m.net_payable), 0) from public.soa_months m where m.agent_id = a.id and m.status <> 'Completed') else null end
    from public.agents a left join b on b.aid = a.id
   where a.tenant_id = public.auth_tenant_id() and public._rks_ok();
$$;
revoke all on function public.rks_agent_list_stats() from public, anon;
grant execute on function public.rks_agent_list_stats() to authenticated;
