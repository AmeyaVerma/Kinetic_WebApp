-- 0948 (admin bug list, bugs 35 and 36)
--  36: the daily "did it get done" reminder lowered the step name ("Did the quote shared get completed?"). It now uses the
--      step name as the booking shows it: Did "Quote shared" get completed?
--  35: undoing a tick within 10 seconds left the date the tick had written on the step. Undo now removes that date too,
--      but only when the tick itself created it (first version, no source, same day, written at the tick). A planned date
--      typed earlier is left as it was.
-- Patches the live function text; stops if the text is not as expected, and says so if it was already applied.
begin;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if position('''Did "'' || p.step_name' in d) > 0 then raise notice '0948: rks_alerts already uses the step name as shown'; 
  else
    n := replace(d, '''Did the '' || lower(p.step_name) || '' get completed?''', '''Did "'' || p.step_name || ''" get completed?''');
    if n = d then raise exception '0948: rks_alerts reminder text not as expected'; end if;
    execute n;
  end if;
end $$;

do $$
declare d text; n text; anchor text := 'untick_reason = ''Undone within 10 seconds'' where id = t.id;';
begin
  d := pg_get_functiondef('public.undo_ff_tick(uuid,uuid)'::regprocedure);
  if position('0948 (bug 35)' in d) > 0 then raise notice '0948: undo_ff_tick already removes its own date'; return; end if;
  if position(anchor in d) = 0 then raise exception '0948: undo_ff_tick text not as expected'; end if;
  n := replace(d, anchor, anchor || $x$
  -- 0948 (bug 35): the date this tick wrote goes with it; a planned date typed earlier stays
  delete from public.ff_step_dates sd using public.lifecycle_steps ls
   where ls.id = t.step_id and ls.code is not null and sd.ff_shipment_id = p_ff and sd.step_code = ls.code
     and sd.version = 1 and sd.source is null and sd.step_date = t.done_on and sd.updated_at >= t.ticked_at - interval '5 seconds';$x$);
  execute n;
end $$;

commit;
