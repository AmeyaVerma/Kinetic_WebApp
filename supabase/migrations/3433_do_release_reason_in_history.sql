-- 3433 (decision 1 of 25 Dec 2026). RKS only. An Admin who releases a DO before it is paid gives a reason, and the window says it is kept in the history. It was kept on the
-- tick, but the booking's History showed only "Done" and the date, so nobody could read it. The line of the DO release now ends with that reason.
-- Every other line, every other company, and who may open the History do not change.
insert into public._functions_before (migration, signature, body)
select 3433, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.rks_booking_history_detail(uuid)']) x on conflict do nothing;

do $x$
declare d text := pg_get_functiondef('public.rks_booking_history_detail(uuid)'::regprocedure); n int;
  o constant text := '''Lifecycle'', t.step_name, null, ''Done '' || to_char(t.done_on, ''DD-Mon-YYYY'')';
begin
  n := (length(d) - length(replace(d, o, ''))) / length(o);
  if n <> 1 then raise exception '3433: rks_booking_history_detail has changed (%)', n; end if;
  execute replace(d, o, o || '
           || case when public.is_rks_tenant(v_t) and exists (select 1 from public.lifecycle_steps ls where ls.id = t.step_id and ls.code = ''imp_do_release_cha'')
                   then coalesce(''. '' || nullif(btrim(t.note), ''''), '''') else '''' end -- 3433');
end $x$;
