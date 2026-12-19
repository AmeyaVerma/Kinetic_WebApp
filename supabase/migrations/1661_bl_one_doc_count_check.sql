-- 1661 · RKS one-document container fill: a document whose container count differs from the booking's number of containers is held
-- (19 Dec, Ameya: "make sure that the document we are taking containers from, has the same no. of containers as stated in the respective
-- booking, if not, inform us"). bl_auto_one_doc gets the status 'count differs'; the edge function writes nothing for such a booking.
-- Undo: 1661_undo.sql.
alter table public.bl_auto_one_doc drop constraint if exists bl_auto_one_doc_status_check;
alter table public.bl_auto_one_doc add constraint bl_auto_one_doc_status_check check (status in ('would add', 'containers added', 'nothing new', 'count differs', 'error'));
