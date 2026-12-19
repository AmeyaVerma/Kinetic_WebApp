-- 2175 (Ameya 20 Dec 2026): "i want the vessel to be saved to master or chosen from the master, but the voyage should be in the master as
-- well" and "if another booking is in the same vessel, match the dates for eta and etds".
--
-- The booking screens now pick the voyage from the vessel's voyages (or add one in a pop-up). This one-off links the RKS bookings that
-- still have a typed vessel or voyage to master data, so they work the same way:
--   1. A vessel name that also carries the voyage ("MED BEYKOZ AX650R" with voyage AX650R) is read as the vessel MED BEYKOZ.
--   2. Each typed vessel is matched to the RKS vessel master by name (case and spaces ignored); a name not there is added to the master.
--   3. Bookings with a voyage number are grouped by vessel + voyage + POL + POD. Each group is matched to that vessel's voyage in master
--      data, or a voyage is added with the group's POL, POD and dates. The dates are those of the booking whose dates were changed last
--      (audit log; else the newest booking); a date that booking lacks is taken from the next one only if it keeps ETA <= ETD <= POD ETA.
--   4. The bookings are linked to that voyage, so the trigger ff_voyage_fill gives every booking in the group the voyage's dates.
-- Bookings with no voyage number get the vessel link only. Deleted, test, closed and cancelled bookings are not touched.
-- Every touched booking's old values are kept in rks_2175_backup, and the master rows added in rks_2175_added, for 2175_undo.sql.
-- Run 2175_dry_run.sql first to see what changes.

do $$
declare
  v_ten constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; -- RKS Global Logistics
  r record; v_vessel uuid; v_voy uuid;
begin
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  perform set_config('app.master_change_apply', '1', true);

  create table if not exists public.rks_2175_backup as
    select id, vessel_id, vessel_name, voyage_id, voyage_no, pol_eta, pol_etd, pod_eta, etd, eta, now() as saved_at
      from public.ff_shipments where false;
  create table if not exists public.rks_2175_added (kind text not null, id uuid not null, name text, added_at timestamptz default now());
  alter table public.rks_2175_backup enable row level security;
  alter table public.rks_2175_added enable row level security;

  create temp table t_scope on commit drop as
    select s.id, s.created_at,
           upper(trim(case when coalesce(trim(s.voyage_no), '') <> '' and upper(trim(s.vessel_name)) like '% ' || upper(trim(s.voyage_no))
                           then left(trim(s.vessel_name), length(trim(s.vessel_name)) - length(trim(s.voyage_no)) - 1)
                           else s.vessel_name end)) as cn,
           nullif(upper(trim(coalesce(s.voyage_no, ''))), '') as vy,
           s.vessel_id, s.voyage_id, s.port_of_loading, s.port_of_loading_id, s.destination, s.destination_port_id,
           (s.pol_eta at time zone 'UTC')::date as pol_eta, (s.pol_etd at time zone 'UTC')::date as pol_etd, (s.pod_eta at time zone 'UTC')::date as pod_eta
      from public.ff_shipments s
     where s.tenant_id = v_ten and s.deleted_at is null and not coalesce(s.is_test, false)
       and not coalesce(s.lc_closed, false) and coalesce(s.workflow_status, '') not in ('Closed', 'Cancelled')
       and coalesce(trim(s.vessel_name), '') <> '' and (s.vessel_id is null or s.voyage_id is null);

  insert into public.rks_2175_backup (id, vessel_id, vessel_name, voyage_id, voyage_no, pol_eta, pol_etd, pod_eta, etd, eta, saved_at)
    select s.id, s.vessel_id, s.vessel_name, s.voyage_id, s.voyage_no, s.pol_eta, s.pol_etd, s.pod_eta, s.etd, s.eta, now()
      from public.ff_shipments s join t_scope t on t.id = s.id
     where not exists (select 1 from public.rks_2175_backup b where b.id = s.id);

  -- 1 + 2: vessels
  for r in select distinct cn from t_scope where vessel_id is null loop
    select v.id into v_vessel from public.vessels v
     where v.tenant_id = v_ten and v.merged_into is null and upper(trim(v.name)) = r.cn
     order by v.created_at limit 1;
    if v_vessel is null then
      insert into public.vessels (tenant_id, name) values (v_ten, r.cn) returning id into v_vessel;
      insert into public.rks_2175_added (kind, id, name) values ('vessel', v_vessel, r.cn);
    end if;
    update t_scope set vessel_id = v_vessel where vessel_id is null and cn = r.cn;
  end loop;
  update public.ff_shipments s set vessel_id = t.vessel_id
    from t_scope t where t.id = s.id and s.vessel_id is null and t.vessel_id is not null;

  -- 3 + 4: voyages, one per vessel + voyage + POL + POD
  create temp table t_dts on commit drop as
    select t.*, coalesce((select max(a.changed_at) from public.audit_log a
                           where a.table_name = 'ff_shipments' and a.record_id::text = t.id::text
                             and ((a.old_data ->> 'pol_eta') is distinct from (a.new_data ->> 'pol_eta')
                               or (a.old_data ->> 'pol_etd') is distinct from (a.new_data ->> 'pol_etd')
                               or (a.old_data ->> 'pod_eta') is distinct from (a.new_data ->> 'pod_eta'))), t.created_at) as dts,
           coalesce(t.port_of_loading_id::text, upper(trim(coalesce(t.port_of_loading, '')))) as polk,
           coalesce(t.destination_port_id::text, upper(trim(coalesce(t.destination, '')))) as podk
      from t_scope t where t.voyage_id is null and t.vy is not null and t.vessel_id is not null;

  for r in
    select g.vessel_id, g.vy, g.polk, g.podk,
           (array_agg(g.port_of_loading order by g.dts desc))[1] as pol, (array_agg(g.port_of_loading_id order by g.dts desc))[1] as pol_id,
           (array_agg(g.destination order by g.dts desc))[1] as pod, (array_agg(g.destination_port_id order by g.dts desc))[1] as pod_id,
           -- the lead booking: dates changed last, preferring one with an ETD
           (array_agg(g.id order by (g.pol_etd is null), g.dts desc))[1] as lead
      from t_dts g group by g.vessel_id, g.vy, g.polk, g.podk
  loop
    select v.id into v_voy from public.vessel_voyages v
     where v.vessel_id = r.vessel_id and upper(trim(coalesce(v.voyage, ''))) = r.vy
       and ((r.pol_id is not null and v.pol_port_id = r.pol_id) or upper(trim(coalesce(v.pol, ''))) = upper(trim(coalesce(r.pol, ''))) or (v.pol is null and v.pol_port_id is null))
       and ((r.pod_id is not null and v.pod_port_id = r.pod_id) or upper(trim(coalesce(v.pod, ''))) = upper(trim(coalesce(r.pod, ''))) or (v.pod is null and v.pod_port_id is null))
     order by v.created_at limit 1;
    if v_voy is null then
      with lead as (select * from t_dts where id = r.lead),
      d as (
        select l.pol_eta as a, l.pol_etd as b, l.pod_eta as c from lead l
      ),
      fill as (
        select d.b, d.c,
               coalesce(d.a, (select x.pol_eta from t_dts x where x.vessel_id = r.vessel_id and x.vy = r.vy and x.polk = r.polk and x.podk = r.podk
                                and x.pol_eta is not null and (d.b is null or x.pol_eta <= d.b) order by x.dts desc limit 1)) as a
          from d
      ),
      fill2 as (
        select f.a, f.c,
               coalesce(f.b, (select x.pol_etd from t_dts x where x.vessel_id = r.vessel_id and x.vy = r.vy and x.polk = r.polk and x.podk = r.podk
                                and x.pol_etd is not null and (f.a is null or x.pol_etd >= f.a) and (f.c is null or x.pol_etd <= f.c) order by x.dts desc limit 1)) as b
          from fill f
      ),
      fill3 as (
        select f.a, f.b,
               coalesce(f.c, (select x.pod_eta from t_dts x where x.vessel_id = r.vessel_id and x.vy = r.vy and x.polk = r.polk and x.podk = r.podk
                                and x.pod_eta is not null and (f.b is null or x.pod_eta >= f.b) order by x.dts desc limit 1)) as c
          from fill2 f
      )
      insert into public.vessel_voyages (tenant_id, vessel_id, voyage, pol, pol_port_id, pod, pod_port_id, pol_eta, pol_etd, pod_eta)
      select v_ten, r.vessel_id, r.vy, nullif(trim(coalesce(r.pol, '')), ''), r.pol_id, nullif(trim(coalesce(r.pod, '')), ''), r.pod_id, f.a, f.b, f.c from fill3 f
      returning id into v_voy;
      insert into public.rks_2175_added (kind, id, name) values ('voyage', v_voy, r.vy);
    end if;
    -- linking makes ff_voyage_fill copy the voyage's number and dates onto each booking: same voyage, same dates
    update public.ff_shipments s set voyage_id = v_voy
      from t_dts g where g.id = s.id and g.vessel_id = r.vessel_id and g.vy = r.vy and g.polk = r.polk and g.podk = r.podk and s.voyage_id is null;
  end loop;

  perform set_config('app.key_change', '', true);
  perform set_config('app.lifecycle_apply', '', true);
  perform set_config('app.master_change_apply', '', true);
end $$;
