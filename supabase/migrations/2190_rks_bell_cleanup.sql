-- 2190: RKS bell clean-up (honest review, 20 Dec 2026). In 7 days RKS Admins got 539 bell alerts and read none.
-- 85% were three kinds: page errors (one per error per Admin), "Payment marked paid" (one per invoice per Admin),
-- and BL checks repeating the same mismatch every time the BL was read again. RKS only: Kinetic is unchanged.
--
-- 1. Page errors leave the bell. Every error is still written to client_errors and listed in Users & Roles > Errors.
--    The bell gets one only when the same error happens 5 times in an hour or to 3 different people, and then at most
--    once a day per error (a real outage, such as the Zoho invoice push failing for everyone).
-- 2. "Payment marked paid" is no longer sent. Paid invoices are on the Accounts screen. "Invoice deleted" and
--    "Booking deleted" still go to Admins.
-- 3. Repeats are grouped: a BL check, page error or Zoho difference with the same title and link as one the person
--    has not read yet updates that alert (newest text, moved to the top, times + 1) instead of adding a new one.
--    The same BL check email is queued at most once a day per person.
-- Alerts that need action (approvals, work assigned, rejected requests, deletes, members, password resets,
-- unpaid invoices, Zoho push failures, cut-offs and the live alerts) are not touched.
-- Existing alerts are not cleared or changed by this file.

begin;

-- how many times a grouped alert happened (1 for every alert that already exists)
alter table public.notifications add column if not exists times integer not null default 1;

-- 1. page errors: RKS gets a bell alert only for an error that keeps happening
create or replace function public.tg_notify_error()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_title text; v_n int; v_people int;
begin
  if new.tenant_id is null or not public.ff_rules_tenant(new.tenant_id) then return new; end if;
  v_title := left('Page error: ' || coalesce(new.message, ''), 120);
  if public.is_rks_tenant(new.tenant_id) then
    select count(*), count(distinct user_id) into v_n, v_people from public.client_errors
     where tenant_id = new.tenant_id and message is not distinct from new.message and created_at > now() - interval '1 hour';
    if v_n < 5 and v_people < 3 then return new; end if;
    if exists (select 1 from public.notifications where tenant_id = new.tenant_id and type = 'page_error' and title = v_title and created_at > now() - interval '1 day') then return new; end if;
    perform public.notify_admins(new.tenant_id, 'page_error', v_title,
      'Happened ' || v_n || ' times for ' || v_people || case when v_people = 1 then ' person' else ' people' end || ' in the last hour. Every error is in Users & Roles > Errors.',
      '/admin/users');
    return new;
  end if;
  if exists (select 1 from public.notifications where tenant_id = new.tenant_id and type = 'page_error' and title = v_title and created_at > now() - interval '10 minutes') then return new; end if;
  perform public.notify_admins(new.tenant_id, 'page_error', v_title, coalesce(new.url, ''), '/admin/users');
  return new;
end $function$;

-- 2. no "Payment marked paid" alert at RKS
create or replace function public.tg_notify_deleted()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not public.ff_rules_tenant(new.tenant_id) then return new; end if;
  if tg_table_name = 'invoices' then
    if old.deleted_at is null and new.deleted_at is not null then perform public.notify_admins(new.tenant_id, 'record_deleted', 'Invoice deleted', coalesce(new.erp_ref, new.invoice_no, 'An invoice') || ' · ' || coalesce(new.delete_reason, 'no reason given'), '/accounts'); end if;
    if old.paid_at is null and new.paid_at is not null and not public.is_rks_tenant(new.tenant_id) then perform public.notify_admins(new.tenant_id, 'payment_paid', 'Payment marked paid', coalesce(new.erp_ref, new.invoice_no, 'An invoice') || ' · ' || coalesce(new.party_name, ''), '/accounts'); end if;
  else
    if old.deleted_at is null and new.deleted_at is not null then perform public.notify_admins(new.tenant_id, 'record_deleted', 'Booking deleted', coalesce(new.ref, 'A booking'), '/freight'); end if;
  end if;
  return new;
end $function$;

-- 3a. group repeats: runs after notifications_no_money (triggers fire in name order), so it compares the title the person sees
create or replace function public.tg_notification_group_repeats()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_id uuid;
begin
  if new.type not in ('bl_check', 'page_error', 'zoho_mismatch') or new.tenant_id is null or not public.is_rks_tenant(new.tenant_id) then return new; end if;
  select id into v_id from public.notifications
   where tenant_id = new.tenant_id and user_id = new.user_id and type = new.type and title = new.title
     and coalesce(link, '') = coalesce(new.link, '') and read_at is null
   order by created_at desc limit 1;
  if v_id is null then return new; end if;
  update public.notifications set body = new.body, created_at = now(), times = times + 1 where id = v_id;
  return null; -- the repeat is folded into the unread alert, no new row
end $function$;
revoke all on function public.tg_notification_group_repeats() from public, anon, authenticated;

drop trigger if exists zz_group_repeats on public.notifications;
create trigger zz_group_repeats before insert on public.notifications
  for each row execute function public.tg_notification_group_repeats();

-- 3b. the same BL check email at most once a day per person
create or replace function public.tg_outbox_bl_check_once_a_day()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if new.event_type <> 'bl_check' or new.tenant_id is null or not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if exists (select 1 from public.notification_outbox o
              where o.tenant_id = new.tenant_id and o.event_type = 'bl_check' and o.recipient is not distinct from new.recipient
                and o.subject is not distinct from new.subject and o.created_at > now() - interval '1 day') then
    return null;
  end if;
  return new;
end $function$;
revoke all on function public.tg_outbox_bl_check_once_a_day() from public, anon, authenticated;

drop trigger if exists zz_bl_check_once_a_day on public.notification_outbox;
create trigger zz_bl_check_once_a_day before insert on public.notification_outbox
  for each row execute function public.tg_outbox_bl_check_once_a_day();

commit;
