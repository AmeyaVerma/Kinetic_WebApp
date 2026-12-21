\set ON_ERROR_STOP 1
create temp table r(n int, ok boolean, note text);
do $$
declare t uuid := gen_random_uuid(); ves uuid; voy uuid; voy2 uuid; b1 uuid; b2 uuid; b3 uuid; b4 uuid; x record;
begin
  insert into vessels(tenant_id,name) values (t,'MSC ALPHA') returning id into ves;
  insert into vessel_voyages(tenant_id,vessel_id,voyage,pol_etd,pod_eta,vgm_cutoff) values (t,ves,'V1','2026-12-28','2027-01-05','2026-12-26 14:00+05:30') returning id into voy;
  -- 1 new booking from the form (flat only) links to V1 and takes master dates + VGM cut-off
  insert into bookings(tenant_id,booking_ref,vessel_name,voyage_no,pol,pod,etd,eta) values (t,'B1','msc alpha','v1','INNSA','AEJEA','2026-12-27','2027-01-04') returning id into b1;
  select * into x from bookings where id=b1;
  insert into r values (1, x.voyage_id=voy and x.etd::date='2026-12-28' and x.eta::date='2027-01-05' and jsonb_array_length(x.vessel_legs)=1 and x.vessel_legs->0->>'plannedVgmCutoff'='2026-12-26T14:00' and x.planned_vgm_cutoff='2026-12-26 14:00+05:30', format('%s %s %s %s',x.voyage_id,x.etd,x.vessel_legs,x.planned_vgm_cutoff));
  -- 2 booking fills master blank (SI cut-off) on link
  insert into bookings(tenant_id,booking_ref,vessel_legs,pol,pod) values (t,'B2', jsonb_build_array(jsonb_build_object('id','L1','vesselName','MSC ALPHA','voyageNo','V1','plannedSiCutoff','2026-12-25T18:00','etdOrigin','2026-12-20')),'INNSA','AEJEA') returning id into b2;
  select * into x from vessel_voyages where id=voy;
  insert into r values (2, x.si_cutoff='2026-12-25 18:00+05:30' and x.pol_etd='2026-12-28', format('%s %s',x.si_cutoff,x.pol_etd));
  -- 3 the master SI fill reached B1
  select * into x from bookings where id=b1;
  insert into r values (3, x.vessel_legs->0->>'plannedSiCutoff'='2026-12-25T18:00' and x.planned_si_cutoff='2026-12-25 18:00+05:30', x.vessel_legs::text);
  -- 4 B2 leg kept master ETD (master wins on link)
  select * into x from bookings where id=b2;
  insert into r values (4, x.vessel_legs->0->>'etdOrigin'='2026-12-28' and x.voyage_id=voy and x.etd::date='2026-12-28', x.vessel_legs::text);
  -- 5 master edit: gate open + berthing + ETD -> both bookings
  update vessel_voyages set gate_open='2026-12-22 08:00+05:30', berthing_at='2026-12-27 06:30+05:30', pol_etd='2026-12-29' where id=voy;
  insert into r values (5, (select count(*) from bookings where voyage_id=voy and vessel_legs->0->>'plannedGateOpen'='2026-12-22T08:00' and vessel_legs->0->>'berthingAt'='2026-12-27T06:30' and etd::date='2026-12-29' and planned_gate_open='2026-12-22 08:00+05:30')=2, (select string_agg(vessel_legs::text,' | ') from bookings));
  -- 6 booking edit of a leg (VGM) -> master -> other booking
  update bookings set vessel_legs = jsonb_set(vessel_legs,'{0,plannedVgmCutoff}','"2026-12-27T10:00"') where id=b2;
  insert into r values (6, (select vgm_cutoff from vessel_voyages where id=voy)='2026-12-27 10:00+05:30' and (select vessel_legs->0->>'plannedVgmCutoff' from bookings where id=b1)='2026-12-27T10:00' and (select planned_vgm_cutoff from bookings where id=b1)='2026-12-27 10:00+05:30', (select vgm_cutoff::text from vessel_voyages where id=voy));
  -- 7 flat edit on B1 ETD (legacy screen path) -> master -> B2
  update bookings set etd='2026-12-30' where id=b1;
  insert into r values (16, (select pol_etd from vessel_voyages where id=voy)='2026-12-30' and (select etd::date from bookings where id=b2)='2026-12-30' and (select vessel_legs->0->>'etdOrigin' from bookings where id=b1)='2026-12-30', 'flat etd');
  update bookings set vessel_legs = jsonb_set(vessel_legs,'{0,etdOrigin}','"2026-12-31"') where id=b1;
  insert into r values (7, (select pol_etd from vessel_voyages where id=voy)='2026-12-31' and (select etd::date from bookings where id=b2)='2026-12-31', (select pol_etd::text from vessel_voyages where id=voy));
  -- 8 transhipment: 2 legs, ETA from last leg, second voyage linked
  insert into bookings(tenant_id,booking_ref,pol,pod,vessel_legs) values (t,'B3','INNSA','USNYC', jsonb_build_array(
     jsonb_build_object('id','a','vesselName','MSC ALPHA','voyageNo','V1'),
     jsonb_build_object('id','b','vesselName','EVER BETA','voyageNo','E9','etaDestination','2027-02-10'))) returning id into b3;
  select * into x from bookings where id=b3;
  select id into voy2 from vessel_voyages where voyage='E9';
  insert into r values (8, x.voyage_id=voy and x.vessel_legs->1->>'voyageId'=voy2::text and x.eta::date='2027-02-10' and x.etd::date='2026-12-31' and (select pod_eta from vessel_voyages where id=voy2)='2027-02-10' and (select pod from vessel_voyages where id=voy2)='USNYC', x.vessel_legs::text);
  -- 9 master change on V1 leaves B3 final ETA (leg 2) alone
  update vessel_voyages set pod_eta='2027-01-07' where id=voy;
  select * into x from bookings where id=b3;
  insert into r values (9, x.eta::date='2027-02-10' and x.vessel_legs->0->>'etaDestination'='2027-01-07', x.vessel_legs::text);
  -- 10 cancelled booking not touched
  update bookings set cancelled=true where id=b2;
  update vessel_voyages set si_cutoff='2026-12-24 12:00+05:30' where id=voy;
  insert into r values (10, (select vessel_legs->0->>'plannedSiCutoff' from bookings where id=b2)<>'2026-12-24T12:00' and (select vessel_legs->0->>'plannedSiCutoff' from bookings where id=b1)='2026-12-24T12:00', '');
  -- 11 picking voyage by id on screen
  insert into vessel_voyages(tenant_id,vessel_id,voyage,pol_etd) values (t,ves,'V2','2027-01-10') returning id into voy2;
  update bookings set vessel_legs = jsonb_build_array((vessel_legs->0) || jsonb_build_object('voyageId',voy2,'voyageNo','V2')) where id=b1;
  select * into x from bookings where id=b1;
  insert into r values (11, x.voyage_id=voy2 and x.voyage_no='V2' and x.etd::date='2027-01-10' and (select gate_open from vessel_voyages where id=voy2) is not null, x.vessel_legs::text);
  -- 12 renaming voyage in master renames on bookings
  update vessel_voyages set voyage='V2X' where id=voy2;
  insert into r values (12, (select voyage_no from bookings where id=b1)='V2X' and (select vessel_legs->0->>'voyageNo' from bookings where id=b1)='V2X', '');
  -- 13 legacy flat-only booking linked by voyage_id (no legs) gets cut-offs from master, without legs built
  insert into bookings(tenant_id,booking_ref) values (t,'B4') returning id into b4;
  update bookings set vessel_legs = null where id=b4;
  -- simulate a 2470-linked booking: write with push flag so no legs are built
  perform set_config('app.kl_voyage_push','1',true);
  update bookings set voyage_id=voy, vessel_name='MSC ALPHA', voyage_no='V1' where id=b4;
  perform set_config('app.kl_voyage_push','',true);
  update vessel_voyages set cy_cutoff='2026-12-26 20:00+05:30' where id=voy;
  select * into x from bookings where id=b4;
  insert into r values (13, x.planned_cy_cutoff='2026-12-26 20:00+05:30' and x.vessel_legs is null and x.etd::date='2026-12-31', format('%s %s',x.planned_cy_cutoff,x.vessel_legs));
  -- 14 list function finds leg-2 bookings
  insert into r values (14, (select count(*) from kl_voyage_bookings((select id from vessel_voyages where voyage='E9')))=1 and (select count(*) from kl_voyage_bookings(voy))=2, (select string_agg(booking_ref||':'||leg_no,',') from kl_voyage_bookings(voy)));
  -- 15 clearing voyage number unlinks
  update bookings set vessel_legs = jsonb_build_array((vessel_legs->0) || '{"voyageNo":"","voyageId":null}') where id=b1;
  insert into r values (15, (select voyage_id from bookings where id=b1) is null, '');
end $$;
select n, ok, case when ok then '' else note end from r order by n;
