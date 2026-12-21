-- 2479 preview: read only. What the backfill would change, as counts.
select 'A fleet: old port takes the moves port' as item, count(*) as rows from public.containers
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and current_port is not null and port is distinct from current_port
union all select 'A fleet: blank moves port takes the typed port', count(*) from public.containers
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and current_port is null and port is not null
union all select 'A fleet: typed depot takes the linked depot name', count(*) from public.containers c join public.empty_depots d on d.id = c.current_depot_id
 where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and c.depot is distinct from d.name
union all select 'A fleet: typed depot gets its link (found in the depot list)', count(*) from public.containers c
 where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and c.current_depot_id is null and nullif(btrim(coalesce(c.depot, '')), '') is not null
   and exists (select 1 from public.empty_depots d where d.tenant_id = c.tenant_id and upper(btrim(d.name)) = upper(btrim(c.depot)))
union all select 'A fleet: typed depot not in the depot list (stays text)', count(*) from public.containers c
 where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and c.current_depot_id is null and nullif(btrim(coalesce(c.depot, '')), '') is not null
   and not exists (select 1 from public.empty_depots d where d.tenant_id = c.tenant_id and upper(btrim(d.name)) = upper(btrim(c.depot)))
union all select 'A fleet: old status words take the moves status', count(*) from public.containers
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and fleet_status is not null
   and status is distinct from public.kl_legacy_status(fleet_status, status)
union all select 'B bookings to link to a voyage', count(*) from public.bookings b
 where b.voyage_id is null and nullif(btrim(coalesce(b.voyage_no, '')), '') is not null and not b.cancelled
   and (nullif(btrim(coalesce(b.vessel_name, '')), '') is not null or b.vessel_id is not null)
union all select 'B   of which the voyage is already in the master', count(*) from public.bookings b
 where b.voyage_id is null and nullif(btrim(coalesce(b.voyage_no, '')), '') is not null and not b.cancelled
   and exists (select 1 from public.vessel_voyages vv join public.vessels v on v.id = vv.vessel_id
                where vv.tenant_id = b.tenant_id and upper(btrim(vv.voyage)) = upper(btrim(b.voyage_no))
                  and (v.id::text = b.vessel_id or upper(btrim(v.name)) = upper(btrim(b.vessel_name))))
union all select 'B   of which they would get an ETD or ETA from the master', count(*) from public.bookings b
 where b.voyage_id is null and not b.cancelled and (b.etd is null or b.eta is null)
   and exists (select 1 from public.vessel_voyages vv join public.vessels v on v.id = vv.vessel_id
                where vv.tenant_id = b.tenant_id and upper(btrim(vv.voyage)) = upper(btrim(b.voyage_no))
                  and (v.id::text = b.vessel_id or upper(btrim(v.name)) = upper(btrim(b.vessel_name)))
                  and (vv.pol_etd is not null or vv.pod_eta is not null))
union all select 'B vessels to add to the master', count(distinct upper(btrim(b.vessel_name))) from public.bookings b
 where nullif(btrim(coalesce(b.voyage_no, '')), '') is not null and nullif(btrim(coalesce(b.vessel_name, '')), '') is not null and b.vessel_id is null
   and not exists (select 1 from public.vessels v where v.tenant_id = b.tenant_id and upper(btrim(v.name)) = upper(btrim(b.vessel_name)))
union all select 'C box listings on bookings', count(*) from public.bookings b cross join lateral unnest(b.container_nos) n
 where b.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and not b.cancelled
union all select 'C boxes out now with no current booking (get one)', count(*) from public.containers c
 where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and c.current_booking_id is null
   and c.fleet_status in ('empty_out', 'full_in', 'on_vessel', 'in_transshipment', 'discharged', 'full_out')
   and exists (select 1 from public.bookings b where upper(c.container_no) = any (select upper(x) from unnest(b.container_nos) x))
union all select 'D Kinetic agents to link to a party', count(*) from public.agents
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and party_id is null
union all select 'D   of which a party of that name exists', count(*) from public.agents a
 where a.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and a.party_id is null
   and exists (select 1 from public.parties p where p.tenant_id = a.tenant_id and p.merged_into is null and upper(btrim(a.name)) in (upper(btrim(p.legal_name)), upper(btrim(p.display_name))));
-- E (needs 2474 for ff_keydate_col; before 2474 read the ff_keydate_code mapping by hand)
-- select count(*) from ff_lifecycle_ticks t join lifecycle_steps st on st.id = t.step_id join ff_shipments s on s.id = t.ff_shipment_id
--  where t.unticked_at is null and not t.skipped and public.ff_keydate_col(s.booking_type, st.code) is not null
--    and (to_jsonb(s) ->> public.ff_keydate_col(s.booking_type, st.code)) is null;
