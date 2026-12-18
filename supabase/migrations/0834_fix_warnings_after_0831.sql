-- 0834 — hotfix after 0831. Home "Warnings to fix", the warning icon, "My day" (rks_today_items) and booking
-- suggestions failed with "permission denied" (HTTP 403) for every login, Admin included.
-- Cause: rks_warnings and rks_booking_suggestions run as the signed-in person and read whole booking rows
-- ("select f.* from public.ff_shipments f"); 0831 closed the sell / quoted sell / sales owner columns to
-- direct reads, so a whole-row read is refused.
-- Fix: both read the bookings through ff_shipments_read() instead: the same rows (same company and access
-- test as the row rule), money columns blank unless Admin. Neither function uses those columns.
-- Nothing else in either function changes. All other functions that read whole booking rows run with owner
-- rights (security definer) and are not affected.
do $$
declare fn text; v text; n text;
begin
  foreach fn in array array['rks_warnings', 'rks_booking_suggestions'] loop
    select pg_get_functiondef(p.oid) into v from pg_proc p where p.proname = fn and p.pronamespace = 'public'::regnamespace;
    n := replace(v, 'select f.* from public.ff_shipments f', 'select f.* from public.ff_shipments_read() f');
    if n = v then raise exception '0834: % text not as expected, nothing changed', fn; end if;
    execute n;
  end loop;
end $$;
