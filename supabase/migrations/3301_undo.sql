-- Undo 3301: bank matches no longer follow a re-issued bank line.
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public._rks_salary_link_guard()', $b$begin
  if tg_op = 'UPDATE' and coalesce(current_setting('app.bank_follow', true), '') = '1' and (to_jsonb(new) - 'txn_id' - 'moved_from') = (to_jsonb(old) - 'txn_id' - 'moved_from') then return new; end if; -- 3301
  if (tg_op = 'INSERT'$b$, $a$begin
  if (tg_op = 'INSERT'$a$],
    array['public.zoho_bank_ingest(uuid,jsonb,jsonb)', $b$  begin v_moved := public._bank_links_follow(p_tenant); -- 3301
  exception when others then v_moved := -1; raise warning 'bank matches not moved: %', sqlerrm; end;
  return jsonb_build_object('lines_new', v_new, 'lines_changed', v_changed, 'lines_removed', v_removed, 'matches_moved', v_moved);$b$, $a$  return jsonb_build_object('lines_new', v_new, 'lines_changed', v_changed, 'lines_removed', v_removed);$a$],
    array['public.zoho_bank_ingest(uuid,jsonb,jsonb)', $b$declare v_moved int := 0; r jsonb; v_new int := 0;$b$, $a$declare r jsonb; v_new int := 0;$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if position(e[2] in d) = 0 then raise exception 'undo 3301: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
drop function if exists public._bank_links_follow(uuid);
-- moved_from is kept: it says which bank line a match was made on.
