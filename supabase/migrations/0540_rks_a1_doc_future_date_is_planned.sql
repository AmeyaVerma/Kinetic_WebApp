-- 0540: after the lifecycle change "Date and Done are separate" (0522): a document dated in the future is only a plan, so it must not tick the step.
-- A1 (0502) ticks a step from an upload; now it does so only when the document's date is today or earlier. A future date leaves the step unticked.
do $$
declare d text := pg_get_functiondef('public.ff_doc_step_date_trg'::regproc); n text;
begin
  n := replace(d, 'if r.code = any (array[''imp_si_draft''', 'if v_date <= v_today and r.code = any (array[''imp_si_draft''');
  if n = d then raise exception 'ff_doc_step_date_trg text not as expected'; end if;
  execute n;
end $$;
