-- 1183 RKS final build, Part E: warn when a line booking number is already on another booking.
-- Written only. NOT APPLIED. Apply after 1182.
-- 0710 already REFUSES the same line booking number among ongoing bookings (trigger guard_booking_no_dup). This adds a WARNING for
-- every other case: a closed, cancelled or older booking of this company that carries the same number. It changes nothing; the
-- booking form asks it while the number is typed and shows "Already on <ref>".
-- Front end: src/lib/lineBookingNo.ts (useLineBookingNoClash) and src/components/rks-booking/LineBookingNoWarning.tsx.
-- Part B owns the booking form: render <LineBookingNoWarning value={lineBookingNo} exclude={shipmentDbId} /> under the
-- "Line booking no." field in RksBookingWizard.tsx and in ShipmentView.tsx (Shipment details edit). Until 1183 is applied the
-- component shows nothing.
-- Rollback: drop function public.rks_line_booking_no_used(text, uuid);

create or replace function public.rks_line_booking_no_used(p_no text, p_exclude uuid default null)
returns table (id uuid, ref text, stage text, created_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_no text := upper(regexp_replace(coalesce(p_no, ''), '\s', '', 'g'));
begin
  if auth.uid() is null or public.auth_tenant_id() is null or public.auth_role() in ('customer', 'agent') then return; end if;
  if length(v_no) < 3 then return; end if;
  return query
    select s.id, s.ref, s.stage::text, s.created_at
      from public.ff_shipments s
     where s.tenant_id = public.auth_tenant_id() and (p_exclude is null or s.id <> p_exclude) and s.deleted_at is null
       and upper(regexp_replace(coalesce(s.line_booking_no, ''), '\s', '', 'g')) = v_no
     order by s.created_at desc limit 5;
end $$;
revoke all on function public.rks_line_booking_no_used(text, uuid) from public, anon;
grant execute on function public.rks_line_booking_no_used(text, uuid) to authenticated;
