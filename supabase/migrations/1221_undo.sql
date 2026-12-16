-- 1221 undo: removes the MNR page's data function. The page then shows a "needs the database update" note.
drop function if exists public.rks_mnr_boxes();
