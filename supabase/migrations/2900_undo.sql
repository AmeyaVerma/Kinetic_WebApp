-- Undo of 2900: free days counted from the day after discharge again.
do $m$
begin
  execute replace(replace(pg_get_functiondef('public._detention_rows(uuid,boolean)'::regprocedure), 'coalesce(b.ret, (select d from today)) - b.dis + 1 end used', 'coalesce(b.ret, (select d from today)) - b.dis end used'), 'else c.dis + c.free_days - 1 end', 'else c.dis + c.free_days end');
  execute replace(replace(pg_get_functiondef('public.ff_free_days(uuid)'::regprocedure), 'v_start + 1;', 'v_start;'), 'v_start + s.free_days - 1)', 'v_start + s.free_days)');
end $m$;
