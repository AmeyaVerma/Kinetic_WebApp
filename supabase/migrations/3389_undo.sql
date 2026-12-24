-- Undo 3389: the tasks open, the notices unread and the mail queued again.
update public.work_items w set status = k.was from public._kept_3389 k where k.tbl = 'work_items' and w.id = k.id and w.status = 'Cancelled';
update public.notifications n set read_at = null from public._kept_3389 k where k.tbl = 'notifications' and n.id = k.id;
update public.notification_outbox o set status = 'Queued', last_error = k.was from public._kept_3389 k where k.tbl = 'notification_outbox' and o.id = k.id and o.status = 'Expired';
drop table if exists public._kept_3389;
update public.profiles set known_as = null where id in ('0137b53c-1264-43df-82ca-938a564fc977', 'be7d3715-3883-4584-82d2-323e96d64cc8', '8b16fab2-7df4-442e-adf7-4275c75bc2cd');
