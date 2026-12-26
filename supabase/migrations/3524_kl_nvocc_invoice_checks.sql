-- A second run stops here and changes nothing; 3524_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3524 and signature = '(done)') then raise exception '3524 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3524 (3120 brought over; "the proforma check on NVOCC"). The proforma check, the line invoice check and the overcharge catcher counted an NVOCC booking's containers from containers.booking_id, a
-- column that does not exist, so on NVOCC bookings the check failed and the screen showed nothing. They count the booking's own boxes now (booking_containers). Also: BL numbers of NVOCC bookings are
-- known, an invoice billed to the shipper or consignee is a note and not a fault, and Outstanding invoices carry the NVOCC booking, shipper, ports, containers and HBL.
-- RKS has no NVOCC booking, so its answers do not change.

create or replace function public._nv_box_nos(p_booking uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(distinct c.container_no), '{}') from public.booking_containers x join public.containers c on c.id = x.container_id
   where x.booking_id = p_booking and coalesce(x.release_reason, '') not in ('swapped', 'unallocated') $$;
revoke all on function public._nv_box_nos(uuid) from public, anon, authenticated;
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.invoice_check(uuid)', $a$select coalesce(nullif(count(*), 0)::int, nullif(substring(b.container_qty::text from '\d+'), '')::int) into v_n from public.containers where booking_id = b.id;$a$, $b$v_n := coalesce(nullif(cardinality(public._nv_box_nos(b.id)), 0), nullif(substring(b.container_qty::text from '\d+'), '')::int);$b$],
    array['public.invoice_check(uuid)', $a$for r in select distinct f.ref, z.no from public.ff_shipments f cross join lateral (values (f.mbl_no), (f.hbl_no)) z(no) where f.tenant_id = i.tenant_id and f.deleted_at is null and f.id is distinct from i.ff_shipment_id and length(public._bl_tight(z.no)) >= 8$a$, $b$for r in select distinct f.ref, z.no from (select x.ref, x.mbl_no, x.hbl_no from public.ff_shipments x where x.tenant_id = i.tenant_id and x.deleted_at is null and x.id is distinct from i.ff_shipment_id
               union all select y.booking_ref, y.mbl_no, y.hbl_no from public.bookings y where y.tenant_id = i.tenant_id and not coalesce(y.cancelled, false) and y.id is distinct from i.booking_id) f cross join lateral (values (f.mbl_no), (f.hbl_no)) z(no) where length(public._bl_tight(z.no)) >= 8$b$],
    array['public.invoice_check(uuid)', $a$  else v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'Customer', 'text', format('Billed to %s, but the booking is for %s.'$a$, $b$  elsif i.ff_shipment_id is null and public._bl_tight(i.party_name) in (public._bl_tight(b.shipper), public._bl_tight(b.consignee)) then
    v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'Customer', 'text', format('Billed to %s, the %s. The booking is for %s.', i.party_name, case when public._bl_tight(i.party_name) = public._bl_tight(b.shipper) then 'shipper' else 'consignee' end, v_cust));
  else v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'Customer', 'text', format('Billed to %s, but the booking is for %s.'$b$],
    array['public._line_charge_notes(uuid,text,jsonb,uuid,uuid,uuid,timestamptz,boolean)', $a$select nullif(count(*), 0) into v_n from public.containers where booking_id = p_booking;$a$, $b$v_n := nullif(cardinality(public._nv_box_nos(p_booking)), 0);$b$],
    array['public.purchase_invoice_check(uuid,uuid,text,text,text[],uuid)', $a$select coalesce(array_agg(public._purchase_tight(container_no)) filter (where container_no is not null), '{}') into v_mine from public.containers where booking_id = p_booking and tenant_id = v_t;$a$, $b$select coalesce(array_agg(public._purchase_tight(z)), '{}') into v_mine from unnest(public._nv_box_nos(p_booking)) z;
    v_bl_ok := length(v_bl) >= 6 and exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t and v_bl in (public._purchase_tight(b.mbl_no), public._purchase_tight(b.hbl_no)));$b$],
    array['public.purchase_invoice_check(uuid,uuid,text,text,text[],uuid)', $a$  if v_ref is null and v_hit = 0 and cardinality(v_bx) > 0 then$a$, $b$  if v_ref is null and length(v_bl) >= 6 then
    select b.booking_ref into v_ref from public.bookings b where b.tenant_id = v_t and not coalesce(b.cancelled, false) and b.id is distinct from p_booking and v_bl in (public._purchase_tight(b.mbl_no), public._purchase_tight(b.hbl_no)) order by b.created_at desc limit 1;
  end if;
  if v_ref is null and v_hit = 0 and cardinality(v_bx) > 0 then$b$],
    array['public.rks_invoice_report(boolean)', $a$i.currency, i.ff_shipment_id,$a$, $b$i.currency, i.ff_shipment_id, i.booking_id,$b$],
    array['public.rks_invoice_report(boolean)', $a$b.ff_shipment_id, s.ref, nullif(trim(s.shipper), ''), nullif(trim(s.consignee), ''),$a$, $b$b.ff_shipment_id, coalesce(s.ref, nb.booking_ref), nullif(trim(coalesce(s.shipper, nb.shipper)), ''), nullif(trim(coalesce(s.consignee, nb.consignee)), ''),$b$],
    array['public.rks_invoice_report(boolean)', $a$nullif(trim(coalesce(s.port_of_loading, s.origin)), ''), nullif(trim(coalesce(s.fpod, s.destination)), ''), c.nos, nullif(trim(s.hbl_no), '')$a$, $b$nullif(trim(coalesce(s.port_of_loading, s.origin, nb.pol)), ''), nullif(trim(coalesce(s.fpod, s.destination, nullif(trim(nb.final_place_of_discharge), ''), nb.pod)), ''), coalesce(c.nos, nullif(array_to_string(case when nb.id is not null then public._nv_box_nos(nb.id) end, ', '), '')), nullif(trim(coalesce(s.hbl_no, nb.hbl_no)), '')$b$],
    array['public.rks_invoice_report(boolean)', $a$left join c on c.ff_shipment_id = b.ff_shipment_id$a$, $b$left join c on c.ff_shipment_id = b.ff_shipment_id
    left join public.bookings nb on nb.id = b.booking_id and nb.tenant_id = v_t and b.ff_shipment_id is null$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3524: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

insert into public._functions_before (migration, signature, body) values (3524, '(done)', 'select 1');
