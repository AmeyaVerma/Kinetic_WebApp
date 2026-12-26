-- 3392 (RKS audit F171). One "Change sailing dates": it lists the bookings a sailing's dates will move, asks where the new dates came from, and keeps that answer in the History of each
-- booking. Also: a booking's second pair of dates (etd / eta, read by the customer portal and old lists) always follows POL ETD and POD ETA at RKS; it stayed behind once the two had
-- differed (RKSF2627000033 showed 20 Jan in one place and 8 Jan in the other).
create table if not exists public.sailing_date_changes (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), voyage_id uuid references public.vessel_voyages(id) on delete set null,
  ff_ids uuid[] not null default '{}', source text not null, note text, old_dates jsonb not null, new_dates jsonb not null, changed_by uuid, changed_by_name text, changed_at timestamptz not null default now());
create index if not exists sailing_date_changes_ff_idx on public.sailing_date_changes using gin (ff_ids);
create index if not exists sailing_date_changes_voyage_idx on public.sailing_date_changes (voyage_id, changed_at desc);
create index if not exists sailing_date_changes_tenant_idx on public.sailing_date_changes (tenant_id);
alter table public.sailing_date_changes enable row level security;
revoke all on public.sailing_date_changes from public, anon, authenticated;

-- the bookings on a voyage and whether they take new dates: the same rule as voyage_dates_to_bookings (closed and cancelled bookings keep their own)
create or replace function public.voyage_moves(p_voyage uuid) returns table (id uuid, ref text, customer_name text, booking_type text, pol text, pod text, boxes integer, follows boolean, why text) language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public.ff_rules_tenant(v_t) or not (public.can_read_ff() or public.can('master.vessels.use')) or public._portal_fenced() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return query select s.id, s.ref, s.customer_name, s.booking_type, coalesce(s.port_of_loading, s.origin), s.destination, (select count(*)::int from public.ff_containers c where c.ff_shipment_id = s.id),
      not (coalesce(s.lc_closed, false) or public.ff_booking_locked(s.id) or coalesce(s.workflow_status, '') in ('Cancelled', 'Closed')),
      case when coalesce(s.workflow_status, '') = 'Cancelled' then 'Cancelled' when coalesce(s.lc_closed, false) or public.ff_booking_locked(s.id) or coalesce(s.workflow_status, '') = 'Closed' then 'Closed' end
    from public.ff_shipments s where s.voyage_id = p_voyage and s.tenant_id = v_t and s.deleted_at is null and not coalesce(s.is_test, false) order by 8 desc, s.ref;
end $$;

-- p_voyage: the sailing in the vessel master; or p_ff for a booking whose voyage is not in the master (only that booking moves). p_seen: the dates the person saw. Gives back how many bookings moved.
create or replace function public.change_sailing_dates(p_voyage uuid, p_ff uuid, p_pol_eta date, p_pol_etd date, p_pod_eta date, p_seen jsonb, p_source text, p_note text default null) returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v public.vessel_voyages%rowtype; s public.ff_shipments%rowtype; v_old jsonb; v_new jsonb := jsonb_build_object('pol_eta', p_pol_eta, 'pol_etd', p_pol_etd, 'pod_eta', p_pod_eta); v_ids uuid[]; v_src text := nullif(btrim(coalesce(p_source, '')), '');
begin
  if auth.uid() is null or v_t is null or not public.is_rks_tenant(v_t) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_src is null then raise exception 'Say where the new dates came from.' using errcode = 'check_violation'; end if;
  if p_voyage is not null then
    select * into v from public.vessel_voyages where id = p_voyage and tenant_id = v_t;
    if not found then raise exception 'That voyage does not exist.' using errcode = 'no_data_found'; end if;
    v_old := jsonb_build_object('pol_eta', v.pol_eta, 'pol_etd', v.pol_etd, 'pod_eta', v.pod_eta);
    if v_old = v_new then return 0; end if;
    perform public.set_voyage_dates_seen(p_voyage, p_pol_eta, p_pol_etd, p_pod_eta, coalesce(p_seen, v_old)); -- checks the right to change them
    select * into v from public.vessel_voyages where id = p_voyage;
    if jsonb_build_object('pol_eta', v.pol_eta, 'pol_etd', v.pol_etd, 'pod_eta', v.pod_eta) is distinct from v_new then return -1; end if; -- the voyage waits for an Admin: nothing has moved yet
    v_ids := array(select m.id from public.ff_shipments m where m.voyage_id = p_voyage and m.tenant_id = v_t and m.deleted_at is null and not coalesce(m.is_test, false) and not coalesce(m.lc_closed, false) and not public.ff_booking_locked(m.id) and coalesce(m.workflow_status, '') not in ('Cancelled', 'Closed'));
  else
    select * into s from public.ff_shipments where id = p_ff and tenant_id = v_t and deleted_at is null for update;
    if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
    if s.voyage_id is not null then raise exception 'This booking is on a voyage now. Open it again and change the dates there.' using errcode = 'restrict_violation'; end if;
    if not public.acc_gate('rb.shipment.use', public.auth_role() = 'admin') then raise exception 'You have not been given permission to change the sailing dates.' using errcode = 'insufficient_privilege'; end if;
    v_old := jsonb_build_object('pol_eta', public.rks_ist_date(s.pol_eta), 'pol_etd', public.rks_ist_date(s.pol_etd), 'pod_eta', public.rks_ist_date(s.pod_eta));
    if v_old = v_new then return 0; end if;
    if p_seen is not null and p_seen <> v_old then raise exception 'Someone changed these dates since you opened the booking. Close this, look at the new dates, then change them again if needed.' using errcode = 'restrict_violation'; end if;
    update public.ff_shipments set pol_eta = p_pol_eta, pol_etd = p_pol_etd, pod_eta = p_pod_eta where id = p_ff;
    v_ids := array[p_ff];
  end if;
  insert into public.sailing_date_changes (tenant_id, voyage_id, ff_ids, source, note, old_dates, new_dates, changed_by, changed_by_name)
  values (v_t, p_voyage, v_ids, left(v_src, 80), nullif(left(btrim(coalesce(p_note, '')), 300), ''), v_old, v_new, auth.uid(), (select p.name from public.profiles p where p.id = auth.uid()));
  return cardinality(v_ids);
end $$;
revoke all on function public.voyage_moves(uuid), public.change_sailing_dates(uuid, uuid, date, date, date, jsonb, text, text) from public, anon;
grant execute on function public.voyage_moves(uuid), public.change_sailing_dates(uuid, uuid, date, date, date, jsonb, text, text) to authenticated;

do $x$
declare d text; a text;
begin
  -- the source stands in each booking's History
  d := pg_get_functiondef('public._ff_history_lines(uuid, uuid)'::regprocedure);
  a := E'c1.what, bf, af from c1\n';
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3392: _ff_history_lines is not as expected'; end if;
  execute replace(d, a, a || E'  union all\n  select sd.changed_at, sd.changed_by, ''Booking'', ''Where the new sailing dates came from'' || case when cardinality(sd.ff_ids) > 1 then '' · '' || cardinality(sd.ff_ids) || '' bookings moved'' else '''' end, null, sd.source || coalesce('': '' || sd.note, '''')\n    from public.sailing_date_changes sd where sd.ff_ids @> array[p_ff] and sd.tenant_id = p_t -- 3392\n');
  -- at RKS etd and eta follow the sailing's dates always, not only while the two were the same; a date taken off goes from both,
  -- except when a booking is put on a voyage that has no dates yet, where the date typed before stays as the fallback
  d := pg_get_functiondef('public.ff_m6_keep_etd_eta()'::regprocedure);
  a := E'begin\n';
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3392: ff_m6_keep_etd_eta is not as expected'; end if;
  execute replace(d, a, E'begin\n  -- 3392\n  if tg_op = ''UPDATE'' and public.is_rks_tenant(new.tenant_id) then\n    if new.pol_etd is distinct from old.pol_etd and (new.pol_etd is not null or new.voyage_id is not distinct from old.voyage_id) then new.etd := new.pol_etd; end if;\n    if new.pod_eta is distinct from old.pod_eta and (new.pod_eta is not null or new.voyage_id is not distinct from old.voyage_id) then new.eta := new.pod_eta; end if;\n  end if;\n');
end $x$;
