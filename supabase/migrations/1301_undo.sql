-- 1301 undo: puts the old container type names back on exactly the rows 1301 changed, then drops its record table.
-- Undo 1302 first if it ran (so the old names are active again); this file stops if 1302's record table is still there.
begin;
do $$
begin
  if to_regclass('public._fix_1301') is null then raise exception '_fix_1301 is missing: nothing to undo'; end if;
  if to_regclass('public._fix_1302') is not null then raise exception 'Run 1302_undo.sql first'; end if;
  update public.ff_containers c set size_type = f.old_value from public._fix_1301 f where f.tbl = 'ff_containers' and f.col = 'size_type' and f.row_id = c.id;
  update public.ff_agent_rates r set container_type = f.old_value from public._fix_1301 f where f.tbl = 'ff_agent_rates' and f.col = 'container_type' and f.row_id = r.id;
  update public.ff_shipments s set container_type = f.old_value from public._fix_1301 f where f.tbl = 'ff_shipments' and f.col = 'container_type' and f.row_id = s.id;
  update public.ff_shipments s set size_of_container = f.old_value from public._fix_1301 f where f.tbl = 'ff_shipments' and f.col = 'size_of_container' and f.row_id = s.id;
  update public.bookings b set container_type = f.old_value from public._fix_1301 f where f.tbl = 'bookings' and f.col = 'container_type' and f.row_id = b.id;
  update public.bookings b set container_details = f.old_json from public._fix_1301 f where f.tbl = 'bookings' and f.col = 'container_details' and f.row_id = b.id;
  update public.rks_booking_drafts d set payload = f.old_json from public._fix_1301 f where f.tbl = 'rks_booking_drafts' and f.col = 'payload' and f.row_id = d.id;
end $$;
drop table public._fix_1301;
commit;
