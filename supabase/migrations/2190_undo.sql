-- Undo 2190: page errors and "Payment marked paid" go back to the bell as before, and repeats are no longer grouped.
-- The two functions are put back exactly as they were live on 20 Dec 2026 before 2190.
begin;
drop trigger if exists zz_group_repeats on public.notifications;
drop function if exists public.tg_notification_group_repeats();
drop trigger if exists zz_bl_check_once_a_day on public.notification_outbox;
drop function if exists public.tg_outbox_bl_check_once_a_day();

create or replace function public.tg_notify_error()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if new.tenant_id is null or not public.ff_rules_tenant(new.tenant_id) then return new; end if;
  if exists (select 1 from public.notifications where tenant_id = new.tenant_id and type = 'page_error' and title = left('Page error: ' || coalesce(new.message, ''), 120) and created_at > now() - interval '10 minutes') then return new; end if;
  perform public.notify_admins(new.tenant_id, 'page_error', left('Page error: ' || coalesce(new.message, ''), 120), coalesce(new.url, ''), '/admin/users');
  return new;
end $function$;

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
    if old.paid_at is null and new.paid_at is not null then perform public.notify_admins(new.tenant_id, 'payment_paid', 'Payment marked paid', coalesce(new.erp_ref, new.invoice_no, 'An invoice') || ' · ' || coalesce(new.party_name, ''), '/accounts'); end if;
  else
    if old.deleted_at is null and new.deleted_at is not null then perform public.notify_admins(new.tenant_id, 'record_deleted', 'Booking deleted', coalesce(new.ref, 'A booking'), '/freight'); end if;
  end if;
  return new;
end $function$;

-- the times column is kept (harmless, default 1) so a bell build that reads it keeps working
commit;
