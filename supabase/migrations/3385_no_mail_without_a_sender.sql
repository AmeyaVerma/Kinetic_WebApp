-- 3385 (RKS audit F74, F154). No email sender is connected, so RKS stops queueing mail nobody will ever send (126 were waiting, 28 had expired). The same news
-- already reaches the bell. The sign-in code is left alone. When a mailbox is connected, _mail_sender_ready() is changed to answer yes; nothing else.
-- Kinetic and Fedrex keep queueing as today.
create or replace function public._mail_sender_ready(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$ select not public.is_rks_tenant(p_tenant) $function$;
revoke all on function public._mail_sender_ready(uuid) from public, anon, authenticated;
create or replace function public.tg_outbox_needs_sender() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.channel = 'email' and new.event_type <> 'otp' and new.tenant_id is not null and not public._mail_sender_ready(new.tenant_id) then return null; end if;
  return new;
end $function$;
revoke all on function public.tg_outbox_needs_sender() from public, anon, authenticated;
drop trigger if exists a0_outbox_needs_sender on public.notification_outbox;
create trigger a0_outbox_needs_sender before insert on public.notification_outbox for each row execute function public.tg_outbox_needs_sender();
