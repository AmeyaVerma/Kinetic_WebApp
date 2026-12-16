-- 1223 (DEV 29, 16 Dec): "Someone saved this step since you opened it" in save_ff_step was raised with errcode serialization_failure,
-- which PostgREST turns into HTTP 500 (a server fault in client_errors, 15 Dec 08:25 and 09:22). It is a normal, deliberate refusal,
-- so it now uses the plain exception code (P0001, HTTP 400) like the other step rules. The message and the guard are unchanged.
-- Guarded: if the text is not exactly one such line, nothing changes. Undo: 1223_undo.sql. Check: 1223_proof.sql.
do $$
declare d text; k text := 'Reload the booking and apply your change again.'' using errcode = ''serialization_failure'';';
begin
  d := pg_get_functiondef('public.save_ff_step(uuid,text,date,text,integer,jsonb)'::regprocedure);
  if d not like '%' || k || '%' then raise notice 'save_ff_step already changed'; return; end if;
  if (length(d) - length(replace(d, k, ''))) / length(k) <> 1 then raise exception 'save_ff_step is not the version this file was written for; nothing changed'; end if;
  execute replace(d, k, 'Reload the booking and apply your change again.'';');
end $$;
