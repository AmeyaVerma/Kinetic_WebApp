-- Undo 1276: puts "20 ft dry" back on exactly the rows 1276 changed, then drops the record table.
begin;
update public.ff_containers c set size_type = f.old_value from public._fix_1276 f where f.tbl = 'ff_containers' and f.row_id = c.id;
update public.ff_agent_rates r set container_type = f.old_value from public._fix_1276 f where f.tbl = 'ff_agent_rates' and f.row_id = r.id;
update public.rks_booking_drafts d set payload = f.old_payload from public._fix_1276 f where f.tbl = 'rks_booking_drafts' and f.row_id = d.id;
drop table public._fix_1276;
commit;
