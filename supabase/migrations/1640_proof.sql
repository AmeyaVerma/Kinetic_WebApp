-- 1640 proof (read only). 1: the pieces exist and the automatic run is still off (1641 turns it on).
select to_regclass('public.bl_auto_config') config, to_regclass('public.bl_auto_reads') reads, to_regclass('public.bl_auto_state') state, to_regclass('public.bl_auto_runs') runs,
       to_regprocedure('public.bl_auto_save_check(uuid, jsonb, text)') save_door, to_regprocedure('public.bl_auto_sync_apply(uuid, jsonb, uuid, uuid, jsonb, jsonb)') sync_door,
       (select value from public.bl_auto_config where key = 'enabled') enabled;
-- 2: save_bl_check and bl_sync_apply accept the server only through the doors (3 places each), and 'server' is a fill source
select (length(a) - length(replace(a, 'public._bl_server()', ''))) / 19 save_check_places, (length(b) - length(replace(b, 'public._bl_server()', ''))) / 19 sync_places, position('''server''' in b) > 0 server_source
from (select pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure) a, pg_get_functiondef('public.bl_sync_apply(uuid, jsonb, text, uuid, uuid, jsonb, jsonb)'::regprocedure) b) x;
-- 3: only the service role may run the doors and the work lists (expect false, false, false, false)
select has_function_privilege('authenticated', 'public.bl_auto_save_check(uuid, jsonb, text)', 'execute') a, has_function_privilege('authenticated', 'public.bl_auto_sync_apply(uuid, jsonb, uuid, uuid, jsonb, jsonb)', 'execute') b,
       has_function_privilege('authenticated', 'public.bl_auto_files_todo(int, int)', 'execute') c, has_table_privilege('authenticated', 'public.bl_auto_config', 'select') d;
-- 4: what the first run would pick up (RKS, open bookings, newest files not yet read by this reader; bookings with a pair to check)
select l.slot, s.ref from public.bl_auto_files_todo((select value::int from public.bl_auto_config where key = 'reader_version'), 50) l join public.ff_shipments s on s.id = l.ff_shipment_id order by s.ref, l.slot;
select s.ref, b.second_slot from public.bl_auto_bookings_todo(100) b join public.ff_shipments s on s.id = b.ff_shipment_id order by s.ref;
