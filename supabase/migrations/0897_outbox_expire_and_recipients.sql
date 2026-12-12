-- 0897  Siddharth #144: expire the old notification queue before any mail sender is connected, and fix the wrong recipients.
--   No mail sender exists yet. When one is switched on it would send every row still 'Queued', including weeks-old alerts and
--   sign-in codes that stopped working after 10 minutes. So:
--   (1) a new status 'Expired' and an expires_at time on each row (sign-in codes: 10 minutes; anything else: 7 days);
--   (2) every RKS row still Queued now is marked Expired (Kinetic and Fedrex rows are left alone);
--   (3) expire_outbox_queue(): Admin only, marks Queued rows past expires_at as Expired; a sender must call it (or skip such rows) first;
--   (4) recipients, patched in place (pg_get_functiondef + replace, idempotent, so the 0281/0315 changes stay):
--       - BL check alerts no longer go to the booking's sales owner at RKS (RKS has no sales owner); Admin and the BL-check tick stay;
--       - the arrival notice goes to the customer's primary contact (0895) and only falls back to the party's general email;
--       - the Monday digest goes to the Admins of this company (memberships), not to every profile whose home company is RKS.
--   Apply after 0895 (the primary contact column). Rollback: see the end of this file.

alter table public.notification_outbox add column if not exists expires_at timestamptz;
alter table public.notification_outbox drop constraint if exists notification_outbox_status_check;
alter table public.notification_outbox add constraint notification_outbox_status_check
  check (status in ('Queued', 'Sending', 'Sent', 'Failed', 'Skipped', 'Expired'));

create or replace function public.outbox_set_expiry() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if new.expires_at is null then
    new.expires_at := coalesce(new.created_at, now()) + case when new.event_type = 'otp' then interval '10 minutes' else interval '7 days' end;
  end if;
  return new;
end $$;
drop trigger if exists aa_outbox_set_expiry on public.notification_outbox;
create trigger aa_outbox_set_expiry before insert on public.notification_outbox for each row execute function public.outbox_set_expiry();

update public.notification_outbox o
   set expires_at = coalesce(o.expires_at, o.created_at + case when o.event_type = 'otp' then interval '10 minutes' else interval '7 days' end);

-- (2) the old RKS queue
update public.notification_outbox o
   set status = 'Expired', last_error = coalesce(o.last_error || ' · ', '') || 'Expired before any mail sender was connected (0897).'
 where o.status = 'Queued' and public.is_rks_tenant(o.tenant_id);

-- (3)
create or replace function public.expire_outbox_queue() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  if not (public.is_admin() and public.is_rks_tenant(public.auth_tenant_id())) then raise exception 'Only an Admin can expire the queue.' using errcode = 'insufficient_privilege'; end if;
  update public.notification_outbox set status = 'Expired', last_error = coalesce(last_error || ' · ', '') || 'Expired: not sent in time.'
   where tenant_id = public.auth_tenant_id() and status = 'Queued' and expires_at < now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.expire_outbox_queue() from public, anon;
grant execute on function public.expire_outbox_queue() to authenticated;

-- (4) recipients
create or replace function public._m8_patch(p_name text, p_old text, p_new text) returns void language plpgsql as $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = p_name limit 1;
  if d is null then raise notice '0897: function % not found, skipped', p_name; return; end if;
  if position(p_new in d) > 0 then raise notice '0897: % already patched', p_name; return; end if;
  if position(p_old in d) = 0 then raise exception '0897: function %: expected text not found: %', p_name, p_old; end if;
  execute replace(d, p_old, p_new);
end $$;

select public._m8_patch('save_bl_check',
  ' or m.user_id = s.sales_owner_id)',
  ' or (m.user_id = s.sales_owner_id and not public.is_rks_tenant(f.tenant_id)))');

select public._m8_patch('rks_queue_arrival_notice',
  'select nullif(trim(email), '''') into v_mail from public.parties where id = p_party and tenant_id = v_t;',
  'select coalesce((select nullif(trim(a.email), '''') from public.party_authorized_persons a where a.party_id = p_party and a.is_primary and nullif(trim(a.email), '''') is not null limit 1), nullif(trim(email), '''')) into v_mail from public.parties where id = p_party and tenant_id = v_t;');

select public._m8_patch('rks_arrival_groups',
  'nullif(trim(p.email), '''') as pmail',
  'coalesce((select nullif(trim(a.email), '''') from public.party_authorized_persons a where a.party_id = p.id and a.is_primary and nullif(trim(a.email), '''') is not null limit 1), nullif(trim(p.email), '''')) as pmail');

select public._m8_patch('rks_queue_monday_digest',
  'select id, email from public.profiles where tenant_id = v_t and role = ''admin'' and lower(coalesce(status, '''')) = ''active'' and nullif(trim(email), '''') is not null',
  'select distinct p.id, p.email from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = v_t and m.role = ''admin'' and lower(coalesce(p.status, ''active'')) = ''active'' and nullif(trim(p.email), '''') is not null');

drop function public._m8_patch(text, text, text);

-- Rollback (by hand): drop trigger aa_outbox_set_expiry on public.notification_outbox; drop function public.outbox_set_expiry();
--   drop function public.expire_outbox_queue(); update public.notification_outbox set status = 'Queued' where status = 'Expired';
--   restore the four functions from 0315 / 0504 / 0505 (their text is in those files); then put the old status check back.
