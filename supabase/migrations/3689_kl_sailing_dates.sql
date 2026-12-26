-- A second run stops here and changes nothing; 3689_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3689 and signature = '(done)') then raise exception '3689 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3689 (C6): "Change sailing dates" at Kinetic (switch sailing_dates): one window for the freight and the NVOCC bookings of a voyage, with where the dates came from, in both histories.
-- change_sailing_dates keeps its order and future checks (set_voyage_dates_seen, 3560, 3562) and still refuses an old window. A transhipment booking moves only on the leg of this voyage
-- (kl_voyage_to_bookings does that already). An NVOCC booking whose voyage is not in the vessel list: its id is given in p_ff, like a freight one. RKS gets the same answers as before.
-- helper of this file only: keeps the body for the undo, then changes one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '3689: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3689, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
alter table public.sailing_date_changes add column if not exists booking_ids uuid[] not null default '{}';
create or replace function public._kl_voyage_nv(p_tenant uuid, p_voyage uuid) returns table(id uuid, leg int, legs int) language sql stable security definer set search_path to 'public' as $function$
  select b.id, l.leg, jsonb_array_length(l.a) from public.bookings b cross join lateral (select case when jsonb_typeof(b.vessel_legs) = 'array' then b.vessel_legs else '[]' end a) x
    cross join lateral (select x.a, (select o::int from jsonb_array_elements(x.a) with ordinality t(e, o) where e ->> 'voyageId' = p_voyage::text limit 1) leg) l
   where b.tenant_id = p_tenant and b.module = 'nvocc' and not coalesce(b.is_test, false) and (l.leg is not null or (b.voyage_id = p_voyage and jsonb_array_length(l.a) = 0)) $function$;
revoke all on function public._kl_voyage_nv(uuid, uuid) from public, anon, authenticated;

select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', $a$v_t is null or not public.is_rks_tenant(v_t) then$a$, $b$v_t is null or not public.feature_on(v_t, 'sailing_dates') then$b$);
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', $a$v_ids uuid[]; v_src$a$, $b$v_ids uuid[]; v_nv uuid[] := '{}'; n public.bookings%rowtype; v_src$b$);
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', $a$not in ('Cancelled', 'Closed'));
  else$a$, $b$not in ('Cancelled', 'Closed'));
    v_nv := array(select w.id from public._kl_voyage_nv(v_t, p_voyage) w join public.bookings b on b.id = w.id where not coalesce(b.cancelled, false) and not coalesce(b.voided, false)); -- Kinetic only: nobody else has NVOCC bookings
  elsif public.kl_tenant(v_t) and exists (select 1 from public.bookings b where b.id = p_ff and b.tenant_id = v_t and b.module = 'nvocc') then
    select * into n from public.bookings where id = p_ff and tenant_id = v_t for update;
    if n.voyage_id is not null or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(n.vessel_legs) = 'array' then n.vessel_legs else '[]' end) e where nullif(e ->> 'voyageId', '') is not null) then raise exception 'This booking is on a voyage now. Open it again and change the dates there.' using errcode = 'restrict_violation'; end if;
    if not public.acc_gate('kb.shipment.use', public.auth_role() = 'admin') then raise exception 'You have not been given permission to change the sailing dates.' using errcode = 'insufficient_privilege'; end if;
    v_old := jsonb_build_object('pol_eta', null, 'pol_etd', public.kl_local_date(n.etd), 'pod_eta', public.kl_local_date(n.eta)); v_new := v_new || '{"pol_eta": null}';
    if v_old = v_new then return 0; end if;
    if p_seen is not null and p_seen || '{"pol_eta": null}' <> v_old then raise exception 'Someone changed these dates since you opened the booking. Close this, look at the new dates, then change them again if needed.' using errcode = 'restrict_violation'; end if;
    if jsonb_typeof(n.vessel_legs) = 'array' and jsonb_array_length(n.vessel_legs) > 1 then raise exception 'This booking has more than one vessel. Change its dates vessel by vessel under Edit.' using errcode = 'restrict_violation'; end if;
    update public.bookings set etd = p_pol_etd::timestamp at time zone 'UTC', eta = p_pod_eta::timestamp at time zone 'UTC',
      vessel_legs = case when jsonb_typeof(vessel_legs) = 'array' and jsonb_array_length(vessel_legs) = 1 then jsonb_build_array(vessel_legs -> 0 || jsonb_build_object('etdOrigin', coalesce(p_pol_etd::text, ''), 'etaDestination', coalesce(p_pod_eta::text, ''))) else vessel_legs end where id = p_ff;
    v_ids := '{}'; v_nv := array[p_ff];
  else$b$);
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', $a$new_dates, changed_by, changed_by_name)$a$, $b$new_dates, changed_by, changed_by_name, booking_ids)$b$);
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', $a$where p.id = auth.uid()));
  return cardinality(v_ids);$a$, $b$where p.id = auth.uid()), v_nv);
  return cardinality(v_ids) + cardinality(v_nv);$b$);

-- the bookings of the window: the NVOCC ones too, with the vessel of the trip this voyage is
select pg_temp.swap('public.voyage_moves(uuid)', $a$ and not coalesce(s.is_test, false) order by 8 desc, s.ref;$a$, $b$ and not coalesce(s.is_test, false)
    union all select b.id, b.booking_ref, b.booking_party_name, 'NVOCC ' || coalesce(b.direction, '') || case when w.legs > 1 then format(', vessel %s of %s', w.leg, w.legs) else '' end, b.pol, b.pod, (select count(*)::int from public.booking_containers c where c.booking_id = b.id),
      not (coalesce(b.cancelled, false) or coalesce(b.voided, false)), case when coalesce(b.cancelled, false) or coalesce(b.voided, false) then 'Cancelled' end
    from public._kl_voyage_nv(v_t, p_voyage) w join public.bookings b on b.id = w.id where public.kl_tenant(v_t) and public.feature_on(v_t, 'sailing_dates') order by 8 desc, 2;$b$);

insert into public._functions_before (migration, signature, body) values (3689, '(done)', 'select 1');
notify pgrst, 'reload schema';
