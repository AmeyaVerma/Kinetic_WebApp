-- 0547 (RKS audit G1, 11 Dec): one function per number, so no page keeps its own copy. WRITTEN AND PROVED, NOT APPLIED to live.
-- All are RKS only (company named rks%), security invoker (company rows only), test and deleted bookings left out, no money returned.
--  rks_agent_booking_stats()    bookings this financial year (1 Apr to 31 Mar), all-time total and last booking date per agent   (B6, S15)
--  rks_customer_booking_stats() the same per booking party                                                                       (B4)
--  rks_in_transit()             bookings with an On board / sailed tick and no Containers discharged / Arrived tick              (B1)
--  rks_bookings_by_month(n)     bookings per month, month = booking request date else creation date, blank lanes left out        (Home chart = Reports)
--  rks_agent_tag_mismatch()     Admin only: agents master vs parties tagged Agent                                                (agent source question Q2; shows only, merges nothing)
--  trigger ff_request_tick_trg  B19: "Booking request received" ticks itself on creation with the creation date (new bookings only; the backfill is a dry-run list, not run)
create or replace function public._rks_ok() returns boolean language sql stable security invoker set search_path to 'public' as
$$ select exists (select 1 from public.tenants t where t.id = public.auth_tenant_id() and t.name ilike 'rks%') $$;

create or replace function public.rks_agent_booking_stats() returns table (agent_id uuid, bookings_fy integer, bookings_total integer, last_booking date)
language sql stable security invoker set search_path to 'public' as $$
  with fy as (select case when extract(month from (now() at time zone 'Asia/Kolkata')) >= 4 then make_date(extract(year from (now() at time zone 'Asia/Kolkata'))::int, 4, 1)
                          else make_date(extract(year from (now() at time zone 'Asia/Kolkata'))::int - 1, 4, 1) end as s)
  select f.agent_ref, (count(*) filter (where (f.created_at at time zone 'Asia/Kolkata')::date >= (select s from fy)))::int, count(*)::int, max((f.created_at at time zone 'Asia/Kolkata')::date)
    from public.ff_shipments f
   where public._rks_ok() and f.tenant_id = public.auth_tenant_id() and f.agent_ref is not null and f.deleted_at is null and not f.is_test and f.parent_id is null
   group by f.agent_ref;
$$;

create or replace function public.rks_customer_booking_stats() returns table (party_id uuid, bookings_total integer, open_bookings integer, last_booking date)
language sql stable security invoker set search_path to 'public' as $$
  select f.booking_party_id, count(*)::int, (count(*) filter (where not coalesce(f.lc_closed, false)))::int, max((f.created_at at time zone 'Asia/Kolkata')::date)
    from public.ff_shipments f
   where public._rks_ok() and f.tenant_id = public.auth_tenant_id() and f.booking_party_id is not null and f.deleted_at is null and not f.is_test and f.parent_id is null
   group by f.booking_party_id;
$$;

create or replace function public.rks_in_transit() returns table (ff_id uuid)
language sql stable security invoker set search_path to 'public' as $$
  select f.id from public.ff_shipments f
   where public._rks_ok() and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null and not f.is_test and f.parent_id is null and not coalesce(f.lc_closed, false)
     and exists (select 1 from public.ff_lifecycle_ticks k where k.ff_shipment_id = f.id and k.unticked_at is null and not coalesce(k.skipped, false) and k.step_name ~* '(on board|sailed)')
     and not exists (select 1 from public.ff_lifecycle_ticks k where k.ff_shipment_id = f.id and k.unticked_at is null and not coalesce(k.skipped, false) and k.step_name ~* '(discharged|arrived)');
$$;

create or replace function public.rks_bookings_by_month(p_months integer default 6) returns table (month date, bookings integer)
language sql stable security invoker set search_path to 'public' as $$
  with m as (select (date_trunc('month', (now() at time zone 'Asia/Kolkata')) - (g || ' months')::interval)::date as d from generate_series(0, greatest(p_months, 1) - 1) g),
  b as (select date_trunc('month', case when f.dsr_booking_request_sent::text ~ '^\d{4}-\d{2}-\d{2}' then left(f.dsr_booking_request_sent::text, 10)::date else (f.created_at at time zone 'Asia/Kolkata')::date end)::date as d
          from public.ff_shipments f
         where public._rks_ok() and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null and not f.is_test and f.parent_id is null
           and (coalesce(trim(f.port_of_loading), trim(f.origin), '') <> '' or coalesce(trim(f.destination), '') <> ''))
  select m.d, (select count(*)::int from b where b.d = m.d) from m order by m.d;
$$;

create or replace function public.rks_agent_tag_mismatch() returns table (agent_id uuid, agent_name text, party_id uuid, tagged_agent boolean)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_admin() or not public._rks_ok() then return; end if;
  return query select a.id, a.name, a.party_id, coalesce(p.roles @> array['Agent']::text[] or p.party_role = 'Agent', false)
    from public.agents a left join public.parties p on p.id = a.party_id
   where a.tenant_id = public.auth_tenant_id() and (a.party_id is null or not coalesce(p.roles @> array['Agent']::text[] or p.party_role = 'Agent', false)) order by a.name;
end $$;

create or replace function public.ff_request_tick_trg() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  begin
    if new.booking_type is not null and public.is_rks_tenant(new.tenant_id) and not coalesce(new.is_test, false) then
      perform public.ff_doc_tick(new.id, case when new.booking_type = 'Import' then 'imp_request' else 'exp_request' end, (new.created_at at time zone 'Asia/Kolkata')::date, 'System', 'Booking created');
    end if;
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists ff_request_tick on public.ff_shipments;
create trigger ff_request_tick after insert on public.ff_shipments for each row execute function public.ff_request_tick_trg();

revoke all on function public._rks_ok(), public.rks_agent_booking_stats(), public.rks_customer_booking_stats(), public.rks_in_transit(), public.rks_bookings_by_month(integer), public.rks_agent_tag_mismatch() from public, anon;
grant execute on function public._rks_ok(), public.rks_agent_booking_stats(), public.rks_customer_booking_stats(), public.rks_in_transit(), public.rks_bookings_by_month(integer), public.rks_agent_tag_mismatch() to authenticated;
