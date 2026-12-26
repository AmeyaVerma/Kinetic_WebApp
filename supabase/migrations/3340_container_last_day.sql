-- 3340 (F51, F144, F49, F121): ONE place works out a container's last day. RKS: the container's own date from its DO, else the booking's
-- "DO valid up to", else its free days counted from its own arrival (at the ICD when the booking goes on to one), the arrival day being day 1.
-- MNR, Home, Free days, the bell, the notices, the customer portal and the SOA all read _container_days. Kinetic keeps its rule: own date, else
-- free days from the booking's "Arrived at FPOD" step. "Arrived at FPOD" is only used for an RKS container whose own arrival date is not typed yet.
-- the bodies replaced here are kept, so the undo puts back exactly what was live (used by 3340 to 3345)
create table if not exists public._functions_before (migration int not null, signature text not null, body text not null, kept_at timestamptz not null default now(), primary key (migration, signature));
alter table public._functions_before enable row level security;
revoke all on public._functions_before from public, anon, authenticated;
insert into public._functions_before (migration, signature, body)
select 3340, x, pg_get_functiondef(x::regprocedure) from unnest(array['public._detention_rows(uuid,boolean)', 'public._return_due(uuid,integer)', 'public.ff_free_days(uuid)', 'public.rks_mnr_boxes()']) x on conflict do nothing;

create or replace function public._container_days(p_tenant uuid, p_test boolean default false, p_ff uuid default null)
returns table(ff_id uuid, container_id uuid, container_no text, size_type text, started_on date, returned_on date, free_days integer, last_day date, clock_end date, days_used integer, days_left integer, over_days integer)
language sql stable security definer set search_path to 'public' as $function$
  with t as materialized (select (now() at time zone 'Asia/Kolkata')::date d, public.is_rks_tenant(p_tenant) rks),
  f as materialized (
    select s.*, public.ff_fpod_differs(s.fpod, s.destination) and not coalesce(s.fpod_port_id = s.destination_port_id, false) onward,
           coalesce(s.lc_closed, false) or (s.closed_at is not null and (s.reopen_until is null or s.reopen_until < now())) shut
      from public.ff_shipments s
     where s.tenant_id = p_tenant and s.booking_type = 'Import' and s.deleted_at is null and (p_ff is null or s.id = p_ff)
       and (p_test or not coalesce(s.is_test, false)) and coalesce(s.workflow_status, '') <> 'Cancelled'),
  tk as materialized (
    select k.ff_shipment_id fid, max(k.done_on) filter (where st.code = 'imp_fpod_arrived') fp, max(k.done_on) filter (where st.code = 'imp_discharged') dc, max(k.done_on) filter (where st.code = 'imp_empty_drop') ed
      from public.ff_lifecycle_ticks k join public.lifecycle_steps st on st.id = k.step_id join f on f.id = k.ff_shipment_id
     where st.code in ('imp_fpod_arrived', 'imp_discharged', 'imp_empty_drop') and k.unticked_at is null and not k.skipped group by 1),
  b as (
    select f.id, c.id cid, c.container_no, c.size_type, f.free_days, f.shut, t.d, t.rks,
           case when f.onward then coalesce(case when t.rks and c.fpod_in_on <= t.d then c.fpod_in_on end, tk.fp)
                else coalesce(case when c.discharged_on <= t.d then c.discharged_on end, tk.dc) end st,
           coalesce(case when c.empty_dropoff_on <= t.d then c.empty_dropoff_on end, case when not t.rks or c.id is null then tk.ed end) ret,
           c.return_by, case when t.rks then f.do_valid_upto end do_day, f.mode = 'Sea FCL' fcl
      from f cross join t left join tk on tk.fid = f.id left join public.ff_containers c on c.ff_shipment_id = f.id),
  -- only a full container (Sea FCL) has the line's free days: no clock on any other booking
  e as (select b.id, b.cid, b.container_no, b.size_type, b.free_days, b.d, b.ret, b.return_by, b.do_day, b.fcl, case when b.fcl then b.st end st, case when b.fcl then b.st + b.free_days - 1 end clk from b where not (b.rks and b.shut and b.ret is null)),
  l as (select e.*, coalesce(e.return_by, case when e.fcl then e.do_day end, e.clk) ld from e)
  select l.id, l.cid, l.container_no, l.size_type, l.st, l.ret, l.free_days, l.ld, l.clk, coalesce(l.ret, l.d) - l.st + 1, l.ld - coalesce(l.ret, l.d), greatest(0, coalesce(l.ret, l.d) - l.ld) from l
$function$;
revoke all on function public._container_days(uuid, boolean, uuid) from public, anon, authenticated;

create or replace function public._detention_rows(p_tenant uuid, p_test boolean default false)
returns table(ff_id uuid, ref text, customer text, line_name text, container_no text, size_type text, discharged_on date, returned_on date, free_days integer, free_ends_on date, days_used integer, days_left integer, over_days integer, expected numeric, currency text, risk text, risk_rank integer)
language sql stable security definer set search_path to 'public' as $function$
  with t as materialized (select (now() at time zone 'Asia/Kolkata')::date d, public.is_rks_tenant(p_tenant) rks),
  c as (
    select x.*, f.ref, f.customer_name, f.line_name, z.e, z.e - coalesce(x.returned_on, t.d) lft, coalesce(greatest(0, coalesce(x.returned_on, t.d) - z.e), 0) ovr
      from public._container_days(p_tenant, p_test) x join public.ff_shipments f on f.id = x.ff_id cross join t
      cross join lateral (select case when t.rks then x.last_day else x.clock_end end e) z
     where f.mode = 'Sea FCL')
  select c.ff_id, c.ref, c.customer_name, c.line_name, c.container_no, c.size_type, c.started_on, c.returned_on, c.free_days, c.e, c.days_used, c.lft, c.ovr,
         case when c.ovr > 0 and exists (select 1 from public.line_detention_slabs s where s.tenant_id = p_tenant and lower(trim(s.line_name)) = lower(trim(coalesce(c.line_name, ''))))
              then (select coalesce(sum(s.rate), 0) from generate_series(1, least(c.ovr, 3650)) g(n)
                     join public.line_detention_slabs s on s.tenant_id = p_tenant and lower(trim(s.line_name)) = lower(trim(coalesce(c.line_name, '')))
                      and g.n between s.from_day and coalesce(s.to_day, 100000)
                      and (s.size = 'ALL' or (s.size = '20' and coalesce(c.size_type, '') like '20%') or (s.size = '40' and coalesce(c.size_type, '') like '40%')))
              else null end,
         (select s2.currency from public.line_detention_slabs s2 where s2.tenant_id = p_tenant and lower(trim(s2.line_name)) = lower(trim(coalesce(c.line_name, ''))) order by s2.from_day limit 1),
         case when c.returned_on is not null then 'Returned' when c.e is null and c.started_on is null then 'Not started' when c.e is null then 'No free days set' when c.lft < 0 then 'Over free time'
              when c.lft <= 1 then 'Ends within 1 day' when c.lft <= 3 then 'Ends within 3 days' else 'Running' end,
         case when c.returned_on is not null then 7 when c.e is null and c.started_on is null then 6 when c.e is null then 5 when c.lft < 0 then 1 when c.lft <= 1 then 2 when c.lft <= 3 then 3 else 4 end
    from c
$function$;

-- the return countdown: containers still out, by last day. RKS counts every container that has a last day; Kinetic only its own dates, as before.
create or replace function public._return_due(p_tenant uuid, p_within integer)
returns table(ff_id uuid, ref text, customer text, line text, day date, left_days integer, n integer, nos text, per_day numeric, currency text)
language sql stable security definer set search_path to 'public' as $function$
  with t as materialized (select (now() at time zone 'Asia/Kolkata')::date d, public.is_rks_tenant(p_tenant) rks),
  o as (select f.id, f.ref, f.customer_name, f.line_name, x.last_day, x.last_day - t.d l, coalesce(nullif(x.container_no, ''), 'No number') no, sl.rate, sl.currency cur
          from public._container_days(p_tenant, false) x join public.ff_shipments f on f.id = x.ff_id cross join t join public.ff_containers c on c.id = x.container_id
          left join lateral (select s.rate, s.currency from public.line_detention_slabs s where s.tenant_id = f.tenant_id and lower(trim(s.line_name)) = lower(trim(f.line_name)) and greatest(1, t.d - x.last_day + 1) between s.from_day and coalesce(s.to_day, 100000)
                               and (s.size = 'ALL' or left(btrim(coalesce(c.size_type, '')), 2) = left(s.size, 2)) order by s.from_day limit 1) sl on true
         where f.parent_id is null and not coalesce(f.lc_closed, false) and (f.closed_at is null or t.rks) and (t.rks or c.return_by is not null)
           and x.last_day is not null and coalesce(c.empty_dropoff_on, c.empty_return_on) is null and x.last_day - t.d <= p_within)
  select id, ref, customer_name, line_name, last_day, l, count(*)::int, string_agg(no, ', ' order by no), sum(rate), min(cur) from o group by 1, 2, 3, 4, 5, 6
$function$;

-- the booking's own line (Lifecycle, Overview): the container still out with the least time left. Without free days it still tells the last day of the DO.
create or replace function public.ff_free_days(p_ff uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; r record; v_from text; n int; v_open int; v_back date;
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found or (s.free_days is null and not public.is_rks_tenant(s.tenant_id)) then return null; end if;
  if s.booking_type is distinct from 'Import' then return case when s.free_days is not null then jsonb_build_object('free_days', s.free_days, 'started', false) end; end if;
  v_from := case when public.ff_fpod_differs(s.fpod, s.destination) and not coalesce(s.fpod_port_id = s.destination_port_id, false) then 'FPOD' else 'POD' end;
  select count(*), count(*) filter (where x.returned_on is null), max(x.returned_on) into n, v_open, v_back from public._container_days(s.tenant_id, true, p_ff) x;
  if n = 0 then return jsonb_build_object('free_days', s.free_days, 'started', false, 'from', v_from); end if; -- closed, or cancelled
  select x.* into r from public._container_days(s.tenant_id, true, p_ff) x where x.last_day is not null and (v_open = 0 or x.returned_on is null) order by x.days_left limit 1;
  if not found then return jsonb_build_object('free_days', s.free_days, 'started', false, 'from', v_from); end if;
  -- start and used are counted back from the last day, so "used" and "left" add up to the free days, also when the DO gave the date (a DO that gives more days than the booking shows 0 used)
  return jsonb_build_object('free_days', s.free_days, 'started', true, 'start', r.last_day - s.free_days + 1, 'end', case when v_open = 0 then v_back end, 'used', case when s.free_days is not null then greatest(0, s.free_days - r.days_left) end, 'left', r.days_left,
    'warn', v_open > 0 and r.days_left in (1, 3), 'over', r.days_left < 0, 'from', v_from, 'ends_on', r.last_day);
end $function$;

-- RKS: when the booking's "DO valid up to" is changed (the line extends the DO), the containers that carried that same date follow it. A container
-- with a different date of its own keeps it. Without this MNR and the bell went on counting to the old day.
create or replace function public.do_valid_moves_containers() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if old.do_valid_upto is not null and public.is_rks_tenant(new.tenant_id) then
    update public.ff_containers set return_by = new.do_valid_upto where ff_shipment_id = new.id and return_by = old.do_valid_upto and empty_dropoff_on is null;
  end if;
  return null;
end $function$;
revoke all on function public.do_valid_moves_containers() from public, anon, authenticated;
drop trigger if exists zz_do_valid_moves_containers on public.ff_shipments;
create trigger zz_do_valid_moves_containers after update of do_valid_upto on public.ff_shipments for each row when (new.do_valid_upto is distinct from old.do_valid_upto) execute function public.do_valid_moves_containers();

-- MNR reads the same rows, matched by the container itself (a container without a number took another one's days before)
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array[$a$select d.* from public._detention_rows(v_ten, false) d$a$, $b$select d.* from public._container_days(v_ten, false) d$b$],
    array[$a$case when f.booking_type = 'Import' then d.discharged_on end, d.free_days, coalesce(c.return_by, d.free_ends_on)$a$, $b$case when f.booking_type = 'Import' then d.started_on end, d.free_days, coalesce(d.last_day, c.return_by)$b$],
    array[$a$case when c.return_by is null then d.days_left else c.return_by - coalesce(c.empty_dropoff_on, (now() at time zone 'Asia/Kolkata')::date) end$a$, 'd.days_left'],
    array[$a$case when c.return_by is null then d.over_days else greatest(0, coalesce(c.empty_dropoff_on, (now() at time zone 'Asia/Kolkata')::date) - c.return_by) end$a$, 'd.over_days'],
    array[$a$x.ff_id = f.id and coalesce(x.container_no, '') = coalesce(c.container_no, '') limit 1$a$, $b$x.ff_id = f.id and x.container_id = c.id limit 1$b$]
  ] loop
    d := pg_get_functiondef('public.rks_mnr_boxes()'::regprocedure);
    if length(d) - length(replace(d, e[1], '')) <> length(e[1]) then raise exception '3340: rks_mnr_boxes is not as expected near: %', left(e[1], 60); end if;
    execute replace(d, e[1], e[2]);
  end loop;
end $x$;
