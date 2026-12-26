-- A second run stops here and changes nothing; 3708_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3708 and signature = '(done)') then raise exception '3708 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3708 The top search finds an NVOCC booking by more than its number (E7: S10, M26; switch search_more): shipper, consignee, vessel, voyage, customer reference, slot partner's
-- booking number, House BL, CRO number and our own DO number, beside booking number, MBL and customer. Each hit says what matched.
-- It runs with the rights of the person who asks (no "security definer"), so the row rules of bookings, bls, cro_documents and kl_delivery_orders decide: a login that may not
-- read NVOCC finds nothing. Staff only, so a portal login never gets an MBL number from here.
create or replace function public.kl_nvocc_search(p_q text, p_limit int default 5)
returns table (id uuid, booking_ref text, customer text, pol text, pod text, matched text, value text)
language sql stable set search_path to 'public' as $$
  with a as (
    select '%' || replace(replace(replace(trim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' as words,
           '%' || regexp_replace(p_q, '[^A-Za-z0-9]', '', 'g') || '%' as tight,
           public.auth_tenant_id() as t
     where length(regexp_replace(coalesce(p_q, ''), '[^A-Za-z0-9]', '', 'g')) >= 2 and (select public.is_staff()) and public.kl_tenant(public.auth_tenant_id()) and public.feature_on(public.auth_tenant_id(), 'search_more')),
  f as (
    select b.id, b.booking_ref, b.booking_party_name, b.pol, b.pod, b.created_at, m.o, m.matched, m.value
      from a join public.bookings b on b.tenant_id = a.t and b.module = 'nvocc' and not coalesce(b.is_test, false)
      cross join lateral (values
        (1, 'Booking', b.booking_ref, true), (2, 'Customer', b.booking_party_name, false), (3, 'MBL', b.mbl_no, true), (4, 'House BL', b.hbl_no, true),
        (6, 'Customer reference', b.customer_reference, false), (7, 'Shipper', b.shipper, false), (8, 'Consignee', b.consignee, false),
        (9, 'Vessel', nullif(concat_ws(' ', b.vessel_name, b.voyage_no), ''), false)) m(o, matched, value, num)
     where m.value ilike a.words or (m.num and regexp_replace(m.value, '[^A-Za-z0-9]', '', 'g') ilike a.tight)
    union all
    select b.id, b.booking_ref, b.booking_party_name, b.pol, b.pod, b.created_at, p.o, p.matched, p.value
      from a cross join lateral (
        select 4 o, 'House BL' matched, l.bl_number value, l.booking_id from public.bls l where l.tenant_id = a.t and l.role = 'House' and l.status <> 'Cancelled' and regexp_replace(l.bl_number, '[^A-Za-z0-9]', '', 'g') ilike a.tight
        union all select 5, 'Slot booking no.', l.carrier_booking_no, l.booking_id from public.bls l where l.tenant_id = a.t and l.status <> 'Cancelled' and regexp_replace(l.carrier_booking_no, '[^A-Za-z0-9]', '', 'g') ilike a.tight
        union all select 10, 'CRO', c.cro_no, c.booking_id from public.cro_documents c where c.tenant_id = a.t and c.voided_at is null and regexp_replace(c.cro_no, '[^A-Za-z0-9]', '', 'g') ilike a.tight
        union all select 11, 'DO', d.do_no, d.booking_id from public.kl_delivery_orders d where d.tenant_id = a.t and d.voided_at is null and regexp_replace(d.do_no, '[^A-Za-z0-9]', '', 'g') ilike a.tight) p
      join public.bookings b on b.id = p.booking_id and b.tenant_id = a.t and b.module = 'nvocc' and not coalesce(b.is_test, false)),
  one as (select distinct on (f.id) f.* from f order by f.id, f.o)
  select one.id, one.booking_ref, one.booking_party_name, one.pol, one.pod, one.matched, one.value from one order by one.o, one.created_at desc limit least(greatest(coalesce(p_limit, 5), 1), 50)
$$;
revoke all on function public.kl_nvocc_search(text, int) from public, anon;
grant execute on function public.kl_nvocc_search(text, int) to authenticated;

insert into public._functions_before (migration, signature, body) values (3708, '(done)', 'select 1');
notify pgrst, 'reload schema';
