-- Undo 3389: the tasks open, the notices unread and the mail queued again.
update public.work_items w set status = k.was from public._kept_3389 k where k.tbl = 'work_items' and w.id = k.id and w.status = 'Cancelled';
update public.notifications n set read_at = null from public._kept_3389 k where k.tbl = 'notifications' and n.id = k.id;
update public.notification_outbox o set status = 'Queued', last_error = k.was from public._kept_3389 k where k.tbl = 'notification_outbox' and o.id = k.id and o.status = 'Expired';
drop table if exists public._kept_3389;
