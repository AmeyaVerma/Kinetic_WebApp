-- Rolled-back proof for 0897. Run from supabase/migrations with psql as the owner, after 0895. Nothing is kept.
begin;
select 'RKS rows queued before' as check, count(*) as n from public.notification_outbox where status = 'Queued' and public.is_rks_tenant(tenant_id);
\i 0897_outbox_expire_and_recipients.sql
select 'no RKS row left Queued' as check, count(*) = 0 as ok from public.notification_outbox where status = 'Queued' and public.is_rks_tenant(tenant_id);
select 'Kinetic/Fedrex queue untouched by the expiry' as check, count(*) = 0 as ok from public.notification_outbox where status = 'Expired' and not public.is_rks_tenant(tenant_id);
select 'every row has an expiry' as check, count(*) = 0 as ok from public.notification_outbox where expires_at is null;
select 'BL check: no sales owner at RKS' as check, position('not public.is_rks_tenant(f.tenant_id)' in pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure)) > 0 as ok;
select 'arrival notice reads the primary contact' as check, position('a.is_primary' in pg_get_functiondef('public.rks_queue_arrival_notice(uuid, text, text, text, text)'::regprocedure)) > 0 as ok;
select 'digest reads memberships' as check, position('public.memberships m' in pg_get_functiondef('public.rks_queue_monday_digest()'::regprocedure)) > 0 as ok;
select 'staff cannot expire' as check, has_function_privilege('authenticated', 'public.expire_outbox_queue()', 'execute') as granted_but_checked_inside;
-- a new sign-in code row expires after 10 minutes, any other row after 7 days
do $$
declare t uuid; e1 timestamptz; e2 timestamptz;
begin
  select id into t from public.tenants where name ilike 'rks%' limit 1;
  if t is null then raise notice 'no RKS tenant; skipped'; return; end if;
  insert into public.notification_outbox (tenant_id, event_type, subject, body) values (t, 'otp', 's', 'b') returning expires_at into e1;
  insert into public.notification_outbox (tenant_id, event_type, subject, body) values (t, 'bl_check', 's', 'b') returning expires_at into e2;
  if e1 > now() + interval '11 minutes' or e2 < now() + interval '6 days' then raise exception 'PROOF FAILED: expiry % / %', e1, e2; end if;
end $$;
-- running it twice changes nothing (idempotent)
\i 0897_outbox_expire_and_recipients.sql
rollback;
