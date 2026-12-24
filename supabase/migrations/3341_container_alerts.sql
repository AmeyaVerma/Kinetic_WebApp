-- 3341 (F49, F149, F121, F144): the bell and the morning notices count every container still out, by its own last day (3340).
-- RKS notices go to Dhananjay, Chitra and Siddharth; Capt. Khurana only once a container is past its last day; not to Sudarshan. The people stand in
-- container_notice_people. In the bell's live list the same people see these lines, and any other admin still does. New: "Free days not set" when
-- containers have arrived and no last day can be counted. Kinetic: same people and wording; its bell now takes the container still out with the least
-- time left, not one picked at random.
insert into public._functions_before (migration, signature, body)
select 3341, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.free_day_warnings()', 'public.rks_alerts()']) x on conflict do nothing;

create table if not exists public.container_notice_people (tenant_id uuid not null references public.tenants (id), user_id uuid not null, only_late boolean not null default false, primary key (tenant_id, user_id));
alter table public.container_notice_people enable row level security;
revoke all on public.container_notice_people from public, anon, authenticated;
insert into public.container_notice_people (tenant_id, user_id, only_late)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, x.u::uuid, x.l from (values
  ('8b16fab2-7df4-442e-adf7-4275c75bc2cd', false), ('0137b53c-1264-43df-82ca-938a564fc977', false), ('594349ec-eea9-40e1-82c9-3cf75ec36ac2', false),
  ('2aee237f-6dc4-4a4a-8fc6-4d77839cd579', true)) x(u, l) on conflict do nothing;

-- who gets a container notice
create or replace function public._container_notice_to(p_tenant uuid, p_late boolean) returns setof uuid language sql stable security definer set search_path to 'public' as $function$
  select p.user_id from public.container_notice_people p join public.memberships m on m.user_id = p.user_id and m.tenant_id = p.tenant_id
   where p.tenant_id = p_tenant and public.is_rks_tenant(p_tenant) and (p_late or not p.only_late)
  union
  select m.user_id from public.memberships m where m.tenant_id = p_tenant and not public.is_rks_tenant(p_tenant) and public.holds_staff(m.user_id, m.tenant_id, 'rb.lifecycle.use')
$function$;
revoke all on function public._container_notice_to(uuid, boolean) from public, anon, authenticated;
-- who sees it in the bell's live list
create or replace function public._container_alert_for(p_tenant uuid, p_user uuid, p_admin boolean, p_late boolean) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select not public.is_rks_tenant(p_tenant) or coalesce((select p_late or not p.only_late from public.container_notice_people p where p.tenant_id = p_tenant and p.user_id = p_user), p_admin)
$function$;
revoke all on function public._container_alert_for(uuid, uuid, boolean, boolean) from public, anon, authenticated;

-- arrived, still out, and no last day: neither a DO date nor free days
create or replace function public._free_days_not_set(p_tenant uuid) returns table(ff_id uuid, ref text, customer text, n integer, since date) language sql stable security definer set search_path to 'public' as $function$
  select f.id, f.ref, f.customer_name, count(*)::int, min(x.started_on) from public._container_days(p_tenant, false) x join public.ff_shipments f on f.id = x.ff_id
   where x.container_id is not null and x.started_on is not null and x.returned_on is null and x.last_day is null and f.parent_id is null and f.mode = 'Sea FCL' group by 1, 2, 3
$function$;
revoke all on function public._free_days_not_set(uuid) from public, anon, authenticated;

create or replace function public.free_day_warnings() returns integer language plpgsql security definer set search_path to 'public' as $function$
declare t record; r record; v_user uuid; n int := 0; v_stage text; v_title text; v_body text; v_type text;
begin
  for t in select id, public.is_rks_tenant(id) rks from public.tenants where public.ff_rules_tenant(id) loop
    -- Kinetic: bookings whose containers have no own last day, once per stage. RKS: every container is in _return_due below.
    for r in
      select d.ff_id, d.ref, d.customer, min(d.days_left) filter (where d.returned_on is null) as lft, min(d.free_ends_on) filter (where d.returned_on is null) as ends_on, count(*) filter (where d.returned_on is null) as open_ctrs
        from public._detention_rows(t.id, false) d
       where not t.rks and d.discharged_on is not null and d.free_days is not null
         and not exists (select 1 from public.ff_containers rc where rc.ff_shipment_id = d.ff_id and rc.return_by is not null and rc.empty_dropoff_on is null)
       group by d.ff_id, d.ref, d.customer
      having count(*) filter (where d.returned_on is null) > 0
    loop
      v_stage := case when r.lft between 1 and 3 then 'f3' when r.lft = 0 then 'f0' when r.lft in (-1, -2) then 'det' else null end;
      if v_stage is null then continue; end if;
      insert into public.alert_log (kind, key) values ('z7_free_days', r.ff_id::text || ':' || v_stage) on conflict do nothing;
      if not found then continue; end if;
      v_type := case when v_stage = 'det' then 'detention_started' else 'free_days_ending' end;
      v_title := case v_stage when 'f3' then 'Free days end in ' || r.lft || ' day' || case when r.lft = 1 then '' else 's' end || ': ' || r.ref
                              when 'f0' then 'Last free day is today: ' || r.ref
                              else 'Detention has started: ' || r.ref end;
      v_body := coalesce(r.customer, '') || ' · ' || r.open_ctrs || ' container' || case when r.open_ctrs = 1 then '' else 's' end || ' not yet returned · free days end ' || to_char(r.ends_on, 'DD Mon YYYY');
      for v_user in select public._container_notice_to(t.id, v_stage = 'det') loop
        perform public.notify_user(t.id, v_user, v_type, v_title, v_body, '/freight/' || r.ff_id);
        n := n + 1;
      end loop;
    end loop;
    for r in select * from public._return_due(t.id, 2) g where g.left_days >= -2 loop
      v_stage := case when r.left_days > 0 then '2' when r.left_days = 0 then '0' else 'o' end;
      insert into public.alert_log (kind, key) values ('return_by', r.ff_id::text || ':' || r.day || ':' || v_stage) on conflict do nothing;
      if not found then continue; end if;
      v_type := case when v_stage = 'o' then 'detention_started' else 'free_days_ending' end;
      v_title := r.n || case when r.n = 1 then ' container' else ' containers' end || case v_stage when '2' then ' to return in ' || r.left_days || case when r.left_days = 1 then ' day: ' else ' days: ' end when '0' then ' must go back today: ' else ' past the last day: ' end || r.ref;
      v_body := coalesce(r.customer, '') || ' · last day ' || to_char(r.day, 'DD Mon YYYY') || ' · ' || left(r.nos, 200);
      for v_user in select public._container_notice_to(t.id, v_stage = 'o') loop
        perform public.notify_user(t.id, v_user, v_type, v_title, v_body, '/mnr-tracking/' || r.ff_id); n := n + 1;
      end loop;
    end loop;
    if t.rks then
      for r in select * from public._free_days_not_set(t.id) loop
        insert into public.alert_log (kind, key) values ('free_days_not_set', r.ff_id::text) on conflict do nothing;
        if not found then continue; end if;
        for v_user in select public._container_notice_to(t.id, false) loop
          perform public.notify_user(t.id, v_user, 'free_days_ending', 'Free days not set: ' || r.ref, coalesce(r.customer, '') || ' · ' || r.n || case when r.n = 1 then ' container is' else ' containers are' end || ' here since ' || to_char(r.since, 'DD Mon YYYY') || ', and the last day cannot be counted. Type the free days on the booking, or upload the DO.', '/freight/' || r.ff_id || '?tab=shipment');
          n := n + 1;
        end loop;
      end loop;
    end if;
  end loop;
  return n;
end $function$;

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array[$a$(select distinct on (x.ff_id) x.* from public._detention_rows(v_ten, false) x order by x.ff_id) d
     where v_ops and not$a$, $b$(select distinct on (x.ff_id) x.* from public._detention_rows(v_ten, false) x where x.returned_on is null and x.days_left is not null order by x.ff_id, x.days_left) d
     where v_ops and not public.is_rks_tenant(v_ten) and not$b$],
    array[$a$      from public._return_due(v_ten, 2) g where v_ops
$a$, $b$      from public._return_due(v_ten, case when public.is_rks_tenant(v_ten) then 3 else 2 end) g where v_ops and public._container_alert_for(v_ten, auth.uid(), v_admin, g.left_days < 0)
    union all
    select 'free_days_ending', 'red', 'Free days not set on ' || z.ref, z.n || case when z.n = 1 then ' container is' else ' containers are' end || ' here since ' || to_char(z.since, 'DD Mon YYYY') || ', and the last day cannot be counted. Type the free days on the booking, or upload the DO.', '/freight/' || z.ff_id || '?tab=shipment', 'fns-' || z.ff_id
      from public._free_days_not_set(v_ten) z where v_ops and public.is_rks_tenant(v_ten) and public._container_alert_for(v_ten, auth.uid(), v_admin, false)
$b$],
    -- RKS: a DO's end day is now each container's last day, so this line is only for a booking without container rows
    array[$a$coalesce(c.empty_dropoff_on, c.empty_return_on) is null and c.return_by is null)$a$, $b$coalesce(c.empty_dropoff_on, c.empty_return_on) is null and c.return_by is null and not public.is_rks_tenant(v_ten))$b$]
  ] loop
    d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
    if length(d) - length(replace(d, e[1], '')) <> length(e[1]) then raise exception '3341: rks_alerts is not as expected near: %', left(e[1], 60); end if;
    execute replace(d, e[1], e[2]);
  end loop;
end $x$;
