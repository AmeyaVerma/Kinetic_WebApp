-- 0265: signed-out visitors (anon) can no longer run staff-only or internal functions.
-- Found by TEST 8: anon could run booking_vgm_missing (0260). Cause: new functions get EXECUTE for PUBLIC
-- by default, and anon inherits it, so "revoke from anon" alone does nothing; we revoke from PUBLIC and
-- grant back to the roles that need it (authenticated = signed-in users, service_role = edge functions).
-- Sign-in functions (resolve_login, record_login_failure, login_lock_status) keep their explicit anon grants
-- and are NOT touched. Apply via execute_sql as one begin; ... commit; (apply_migration crashes the connector).

begin;

-- A. Staff RPCs and helpers (they read or write bookings / bills / sanctions data; none is used before sign-in)
revoke execute on function public.booking_vgm_missing(uuid) from public, anon;
revoke execute on function public.nvocc_roll_cargo(uuid, text, timestamptz, timestamptz) from public, anon;
revoke execute on function public.submit_nvocc_purchase_invoice(uuid, text, uuid, jsonb, text) from public, anon;
revoke execute on function public.payables_list_nvocc() from public, anon;
revoke execute on function public.nvocc_purchase_invoice_status(uuid) from public, anon;
revoke execute on function public.bk_sanctions_hits(public.bookings) from public, anon;
revoke execute on function public.bk_port_is_indian(text) from public, anon;

-- B. Booking trigger functions (internal; fire only from triggers on bookings)
revoke execute on function public.bk_haz_approval() from public, anon;
revoke execute on function public.bk_k6_rules() from public, anon;
revoke execute on function public.bk_oog_approval() from public, anon;
revoke execute on function public.bk_sanctions_approval() from public, anon;
revoke execute on function public.bk_sanctions_confirm() from public, anon;

-- Grant back explicitly so signed-in staff, the portal and edge functions behave exactly as before
grant execute on function public.booking_vgm_missing(uuid) to authenticated, service_role;
grant execute on function public.nvocc_roll_cargo(uuid, text, timestamptz, timestamptz) to authenticated, service_role;
grant execute on function public.submit_nvocc_purchase_invoice(uuid, text, uuid, jsonb, text) to authenticated, service_role;
grant execute on function public.payables_list_nvocc() to authenticated, service_role;
grant execute on function public.nvocc_purchase_invoice_status(uuid) to authenticated, service_role;
grant execute on function public.bk_sanctions_hits(public.bookings) to authenticated, service_role;
grant execute on function public.bk_port_is_indian(text) to authenticated, service_role;
grant execute on function public.bk_haz_approval() to authenticated, service_role;
grant execute on function public.bk_k6_rules() to authenticated, service_role;
grant execute on function public.bk_oog_approval() to authenticated, service_role;
grant execute on function public.bk_sanctions_approval() to authenticated, service_role;
grant execute on function public.bk_sanctions_confirm() to authenticated, service_role;

commit;
