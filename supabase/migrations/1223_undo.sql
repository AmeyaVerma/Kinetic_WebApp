-- 1223 undo: puts the errcode back to serialization_failure (HTTP 500).
do $$
declare d text; k text := 'Reload the booking and apply your change again.'';';
begin
  d := pg_get_functiondef('public.save_ff_step(uuid,text,date,text,integer,jsonb)'::regprocedure);
  if (length(d) - length(replace(d, k, ''))) / length(k) = 1 then
    execute replace(d, k, 'Reload the booking and apply your change again.'' using errcode = ''serialization_failure'';');
  end if;
end $$;
