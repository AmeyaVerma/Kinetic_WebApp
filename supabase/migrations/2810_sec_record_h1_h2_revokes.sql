-- 2810: records in the repo two security fixes that were applied on live on 22 Dec 2026 with Ameya's yes (audit SECURITY_AUDIT_22DEC, H1 and H2).
-- Live migration names: sec_revoke_kl_voyage_from_leg_public_exec and sec_revoke_booking_charge_lines_writes. Without this file a rebuild from the
-- repo would open both again. Running it again on live changes nothing.
--   H1  kl_voyage_from_leg is SECURITY DEFINER with no sign-in or company check, and anyone (anon included) could call it and move a voyage's ETA,
--       ETD, cut-offs and terminal. Only triggers call it (2480), and they run as the table owner, so nobody needs EXECUTE.
--   H2  the view booking_charge_lines runs as its owner (bypasses RLS), and every signed-in login, portal logins included, could insert, change
--       or delete buy/sell charge lines through it on any booking. Writes are now closed. Reads stay as they are.
--       Deliberately NOT done: ALTER VIEW ... SET (security_invoker = true). The booking_charges table policy is Admin-only, so Accounts would
--       lose the sell lines they read through this view. Leave it until booking_charges has a read policy for Accounts.
-- Undo: 2810_undo.sql (it re-opens both holes: only for an emergency). Proof: 2810_proof.sql.

revoke execute on function public.kl_voyage_from_leg(uuid, jsonb, text[], boolean) from public, anon, authenticated;

revoke insert, update, delete, truncate on public.booking_charge_lines from authenticated, anon, public;
