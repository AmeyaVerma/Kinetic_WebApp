/* Kinetic NVOCC, 24 Dec (Siddharth: "make kinetic look and function like i like things"). NOT APPLIED until he says yes.
   The proforma check, the line invoice check and the overcharge catcher counted an NVOCC booking's containers from containers.booking_id, a column that does not exist, so on
   NVOCC bookings the check gave nothing and one line invoice could empty the purchase list. They now count the booking's own boxes (booking_containers).
   Also: BL numbers of NVOCC bookings are known, and Outstanding invoices carry the NVOCC booking, shipper, ports, containers and HBL. */
create or replace function public._nv_box_nos(p_booking uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(distinct c.container_no), '{}') from public.booking_containers x join public.containers c on c.id = x.container_id
   where x.booking_id = p_booking and coalesce(x.release_reason, '') not in ('swapped', 'unallocated') $$;
revoke all on function public._nv_box_nos(uuid) from public, anon, authenticated;

create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
begin if n <> 1 then raise exception 'swap on %: found % times: %', p_fn, n, left(p_old, 80); end if; execute replace(d, p_old, p_new); end $$;

do $m$ begin
  perform pg_temp.swap('public.invoice_check(uuid)', $a$select coalesce(nullif(count(*), 0)::int, nullif(substring(b.container_qty::text from '\d+'), '')::int) into v_n from public.containers where booking_id = b.id;$a$,
    $a$v_n := coalesce(nullif(cardinality(public._nv_box_nos(b.id)), 0), nullif(substring(b.container_qty::text from '\d+'), '')::int);$a$);
  perform pg_temp.swap('public.invoice_check(uuid)', $a$for r in select distinct f.ref, z.no from public.ff_shipments f cross join lateral (values (f.mbl_no), (f.hbl_no)) z(no) where f.tenant_id = i.tenant_id and f.deleted_at is null and f.id is distinct from i.ff_shipment_id and length(public._bl_tight(z.no)) >= 8$a$,
    $a$for r in select distinct f.ref, z.no from (select x.ref, x.mbl_no, x.hbl_no from public.ff_shipments x where x.tenant_id = i.tenant_id and x.deleted_at is null and x.id is distinct from i.ff_shipment_id
               union all select y.booking_ref, y.mbl_no, y.hbl_no from public.bookings y where y.tenant_id = i.tenant_id and not coalesce(y.cancelled, false) and y.id is distinct from i.booking_id) f cross join lateral (values (f.mbl_no), (f.hbl_no)) z(no) where length(public._bl_tight(z.no)) >= 8$a$);
  -- NVOCC invoices often go to the shipper or the consignee, not the booking party: a note, not a fault
  perform pg_temp.swap('public.invoice_check(uuid)', $a$  else v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'Customer', 'text', format('Billed to %s, but the booking is for %s.'$a$,
    $a$  elsif i.ff_shipment_id is null and public._bl_tight(i.party_name) in (public._bl_tight(b.shipper), public._bl_tight(b.consignee)) then
    v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'Customer', 'text', format('Billed to %s, the %s. The booking is for %s.', i.party_name, case when public._bl_tight(i.party_name) = public._bl_tight(b.shipper) then 'shipper' else 'consignee' end, v_cust));
  else v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'Customer', 'text', format('Billed to %s, but the booking is for %s.'$a$);
  perform pg_temp.swap('public._line_charge_notes(uuid,text,jsonb,uuid,uuid,uuid,timestamptz,boolean)', 'select nullif(count(*), 0) into v_n from public.containers where booking_id = p_booking;', 'v_n := nullif(cardinality(public._nv_box_nos(p_booking)), 0);');
  perform pg_temp.swap('public.purchase_invoice_check(uuid,uuid,text,text,text[],uuid)', $a$select coalesce(array_agg(public._purchase_tight(container_no)) filter (where container_no is not null), '{}') into v_mine from public.containers where booking_id = p_booking and tenant_id = v_t;$a$,
    $a$select coalesce(array_agg(public._purchase_tight(z)), '{}') into v_mine from unnest(public._nv_box_nos(p_booking)) z;
    v_bl_ok := length(v_bl) >= 6 and exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t and v_bl in (public._purchase_tight(b.mbl_no), public._purchase_tight(b.hbl_no)));$a$);
  perform pg_temp.swap('public.purchase_invoice_check(uuid,uuid,text,text,text[],uuid)', $a$  if v_ref is null and v_hit = 0 and cardinality(v_bx) > 0 then$a$,
    $a$  if v_ref is null and length(v_bl) >= 6 then
    select b.booking_ref into v_ref from public.bookings b where b.tenant_id = v_t and not coalesce(b.cancelled, false) and b.id is distinct from p_booking and v_bl in (public._purchase_tight(b.mbl_no), public._purchase_tight(b.hbl_no)) order by b.created_at desc limit 1;
  end if;
  if v_ref is null and v_hit = 0 and cardinality(v_bx) > 0 then$a$);
  perform pg_temp.swap('public.rks_invoice_report(boolean)', 'i.currency, i.ff_shipment_id,', 'i.currency, i.ff_shipment_id, i.booking_id,');
  perform pg_temp.swap('public.rks_invoice_report(boolean)', $a$b.ff_shipment_id, s.ref, nullif(trim(s.shipper), ''), nullif(trim(s.consignee), ''),$a$, $a$b.ff_shipment_id, coalesce(s.ref, nb.booking_ref), nullif(trim(coalesce(s.shipper, nb.shipper)), ''), nullif(trim(coalesce(s.consignee, nb.consignee)), ''),$a$);
  perform pg_temp.swap('public.rks_invoice_report(boolean)', $a$nullif(trim(coalesce(s.port_of_loading, s.origin)), ''), nullif(trim(coalesce(s.fpod, s.destination)), ''), c.nos, nullif(trim(s.hbl_no), '')$a$,
    $a$nullif(trim(coalesce(s.port_of_loading, s.origin, nb.pol)), ''), nullif(trim(coalesce(s.fpod, s.destination, nullif(trim(nb.final_place_of_discharge), ''), nb.pod)), ''), coalesce(c.nos, nullif(array_to_string(case when nb.id is not null then public._nv_box_nos(nb.id) end, ', '), '')), nullif(trim(coalesce(s.hbl_no, nb.hbl_no)), '')$a$);
  perform pg_temp.swap('public.rks_invoice_report(boolean)', 'left join c on c.ff_shipment_id = b.ff_shipment_id', 'left join c on c.ff_shipment_id = b.ff_shipment_id
    left join public.bookings nb on nb.id = b.booking_id and nb.tenant_id = v_t and b.ff_shipment_id is null');
end $m$;
