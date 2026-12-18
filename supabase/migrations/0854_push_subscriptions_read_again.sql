-- 0854: Settings > Phone notifications could not list devices again ("GET push_subscriptions -> 403" in client_errors, 11-12 Dec).
-- The column grant from 0209 is gone on live (no column privileges for authenticated), so every read is refused before RLS.
-- Put back exactly 0209's grant: the safe columns only (never endpoint, p256dh or auth). The RLS policy is unchanged
-- (own devices, or every device of your company for an Admin).
revoke all on public.push_subscriptions from anon;
grant select (id, tenant_id, user_id, device_key, label, created_at, last_used_at) on public.push_subscriptions to authenticated;
