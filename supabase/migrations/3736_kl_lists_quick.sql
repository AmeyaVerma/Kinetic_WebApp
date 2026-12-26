-- A second run stops here and changes nothing; 3736_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3736 and signature = '(done)') then raise exception '3736 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3736 (test of the joined round two): the Kinetic lists stay quick when there are more bookings. With five times today's bookings Home alerts and the NVOCC list took 5 seconds.
--  1. _kl_mnr_boxes spent 9 tenths of its time on compiling itself (jit) because the planner expects far more rows than there are. It is not compiled any more.
--  2. The clock of one booking worked out every date of a container up to 26 times. Each step is worked out once now. Same answers.
--  3. The DO desk does not ask again what is missing for a DO that is issued already (the screen never showed it).
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;
alter function public._kl_mnr_boxes(uuid, uuid) set jit to off;
select pg_temp.swaps(3736, 'public._kl_box_clock(uuid)', E'  ev as (\n', E'  ev as materialized (\n', E'  ev2 as (\n', E'  ev2 as materialized (\n', E'  t as (\n', E'  t as materialized (\n', E'  f as (\n', E'  f as materialized (\n', '  g as (select f.*', '  g as materialized (select f.*');
select pg_temp.swaps(3736, 'public.kl_do_board()', '    problem := public.kl_do_problem(r.id);', '    problem := case when do_id is null then public.kl_do_problem(r.id) end;');

insert into public._functions_before (migration, signature, body) values (3736, '(done)', 'select 1');
notify pgrst, 'reload schema';
