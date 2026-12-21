-- Proof for 2480 (read only). Expect: 7 new voyage columns, the legs trigger in place before the 2470 trigger, no booking with legs
-- whose flat voyage_id differs from its first leg, and every leg voyageId pointing at a voyage.
select 'voyage columns' k, count(*)::text v from information_schema.columns
 where table_schema='public' and table_name='vessel_voyages' and column_name in ('vgm_cutoff','si_cutoff','gate_open','gate_close','cy_cutoff','berthing_at','sailing_at')
union all select 'legs trigger', count(*)::text from pg_trigger where tgname='ab0_kl_bk_legs_sync'
union all select 'flat vs first leg mismatch', count(*)::text from public.bookings
 where jsonb_typeof(vessel_legs)='array' and jsonb_array_length(vessel_legs)>0 and voyage_id::text is distinct from nullif(vessel_legs->0->>'voyageId','')
union all select 'legs on a missing voyage', count(*)::text from public.bookings b, jsonb_array_elements(case when jsonb_typeof(b.vessel_legs)='array' then b.vessel_legs else '[]' end) x
 where nullif(x->>'voyageId','') is not null and not exists (select 1 from public.vessel_voyages v where v.id::text = x->>'voyageId');
