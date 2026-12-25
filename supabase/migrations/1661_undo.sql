-- Undo 1661 (rows held for a count are kept as 'error' so the constraint can go back)
update public.bl_auto_one_doc set status = 'error' where status = 'count differs';
alter table public.bl_auto_one_doc drop constraint if exists bl_auto_one_doc_status_check;
alter table public.bl_auto_one_doc add constraint bl_auto_one_doc_status_check check (status in ('would add', 'containers added', 'nothing new', 'error'));
