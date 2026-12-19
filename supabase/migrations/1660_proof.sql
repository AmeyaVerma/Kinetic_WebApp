-- 1660 proof (read only). 1: the pieces exist, the mode is preview, drafts are in the read list, only the service role runs the work list.
select to_regclass('public.bl_auto_one_doc') one_doc, to_regprocedure('public.bl_auto_one_doc_todo(int)') todo,
       (select value from public.bl_auto_config where key = 'one_doc_fill') mode,
       (select pg_get_constraintdef(oid) from pg_constraint where conname = 'bl_auto_reads_slot_check') slots,
       has_function_privilege('authenticated', 'public.bl_auto_one_doc_todo(int)', 'execute') authenticated_can_run;
-- 2: the drafts waiting to be read, and the bookings the one-document fill will look at
select l.slot, count(*) from public.bl_auto_files_todo((select value::int from public.bl_auto_config where key = 'reader_version'), 50) l group by 1 order by 1;
select s.ref, t.hbl_check_id is not null hbl, t.mbl_check_id is not null mbl, t.hbl_draft_read_id is not null hbl_draft, t.mbl_draft_read_id is not null mbl_draft
from public.bl_auto_one_doc_todo(100) t join public.ff_shipments s on s.id = t.ff_shipment_id order by s.ref;
-- 3 (after the server has run in preview): what would be added, per booking
select s.ref, o.status, o.docs, jsonb_array_length(o.boxes) boxes, o.detail from public.bl_auto_one_doc o join public.ff_shipments s on s.id = o.ff_shipment_id order by s.ref;
