-- A second run stops here and changes nothing; 3570_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3570 and signature = '(done)') then raise exception '3570 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3570 RKS (and Kinetic freight): a final place that is another port, e.g. Hazira, is not called an ICD (owner, 25 Dec). The free days still start on arrival there and
-- there is no job order step; both were already so (3324, 3430). Only the words change: the refusals and the weekly check say the place's own name or "final place".
-- helpers of this file only: keep the body for the undo, then change one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
select pg_temp.swap(3570, 'public.guard_ff_container_dates()', $a$'In at the ICD'$a$, $b$'In at ' || coalesce(nullif(btrim(s.fpod), ''), 'the final place')$b$);
select pg_temp.swap(3570, 'public.guard_ff_container_dates()', $a$'Out of the ICD'$a$, $b$'Out of ' || coalesce(nullif(btrim(s.fpod), ''), 'the final place')$b$);
select pg_temp.swap(3570, 'public.guard_ff_container_dates()', $a$'the ICD in'$a$, $b$coalesce(nullif(btrim(s.fpod), ''), 'the final place') || ' in'$b$, 2);
select pg_temp.swap(3570, 'public.guard_ff_container_dates()', $a$'the ICD out'$a$, $b$coalesce(nullif(btrim(s.fpod), ''), 'the final place') || ' out'$b$, 2);
select pg_temp.swap(3570, 'public._rks_chk_containers(uuid,date)', $a$'ICD in'$a$, $b$'Final place in'$b$, 2);
select pg_temp.swap(3570, 'public._rks_chk_containers(uuid,date)', $a$'ICD out'$a$, $b$'Final place out'$b$, 2);

insert into public._functions_before (migration, signature, body) values (3570, '(done)', 'select 1');
