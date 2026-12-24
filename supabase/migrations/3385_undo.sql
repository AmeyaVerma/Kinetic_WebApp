-- Undo 3385: mail is queued again.
drop trigger if exists a0_outbox_needs_sender on public.notification_outbox;
drop function if exists public.tg_outbox_needs_sender();
drop function if exists public._mail_sender_ready(uuid);
