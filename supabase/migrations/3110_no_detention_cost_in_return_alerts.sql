/* Siddharth, 24 Dec: "remove detention slabs for now ... we dont know yet and i dont wanna show them false data". The return alerts name the containers and the day, no cost. */
do $m$ declare d text := pg_get_functiondef('public.rks_alerts()'::regprocedure); o text := '
             || case when g.per_day > 0 and public.acc_gate(''agents.agreement.view'', false) then ''. Detention about '' || g.currency || '' '' || public._inr_text(g.per_day) || '' a day'' else '''' end'; begin
  if (length(d) - length(replace(d, o, ''))) / length(o) <> 1 then raise exception 'not found once'; end if; execute replace(d, o, '');
end $m$;
