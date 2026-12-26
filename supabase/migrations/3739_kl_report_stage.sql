-- A second run stops here and changes nothing; 3739_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3739 and signature = '(done)') then raise exception '3739 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3739 The Company report, the MIS and the MD Home have an NVOCC booking at the stage where every other page has it (test of the join, 26 Dec).
-- They worked the stage out from the planned dates; Home, the NVOCC list, Everything and My work ask _kl_stages (what is entered). The report's booking now carries that
-- stage as "st" and is closed where _kl_stages has it closed. Kinetic only: _nv_report_bookings holds NVOCC bookings and nothing else. Needs 3581.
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

select pg_temp.swaps(3739, 'public._nv_report_bookings(uuid)',
  $a$jsonb_build_object('nv', true, 'id', b.id,$a$, $b$jsonb_build_object('nv', true, 'st', g.stage_no, 'id', b.id,$b$,
  $a$'closed', s.j ? 'lc_close',$a$, $b$'closed', coalesce(g.closed, s.j ? 'lc_close'),$b$,
  $a$from b left join s on s.booking_id = b.id$a$, $b$from b left join public._kl_stages(p_tenant, null) g on g.booking_id = b.id left join s on s.booking_id = b.id$b$);

insert into public._functions_before (migration, signature, body) values (3739, '(done)', 'select 1');
notify pgrst, 'reload schema';
