-- Undo of 2940: no DO reader, and bookings closed through closed_at are listed on MNR again.
drop function if exists public.rks_mnr_do();
do $m$ begin execute replace(pg_get_functiondef('public.rks_mnr_boxes()'::regprocedure), ' and (f.closed_at is null or f.reopen_until > now())', ''); end $m$;
